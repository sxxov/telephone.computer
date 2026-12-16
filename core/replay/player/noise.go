package player

import (
	"context"
	"crypto/cipher"
	"encoding/binary"
	"errors"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
	"go.mau.fi/whatsmeow"
	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/proto/waCert"
	"go.mau.fi/whatsmeow/proto/waWa6"
	"go.mau.fi/whatsmeow/socket"
	"go.mau.fi/whatsmeow/util/gcmutil"
	"go.mau.fi/whatsmeow/util/hkdfutil"
	"go.mau.fi/whatsmeow/util/keys"
	"google.golang.org/protobuf/proto"
)

// The server's half of WhatsApp's transport, as whatsmeow's socket package speaks the client's: frames on the
// websocket, the Noise XX handshake under a certificate chain, then binary XML nodes in AES-GCM frames. The handshake
// runs on whatsmeow's own socket.NoiseHandshake, whose symmetric state is the same on both sides.

// noiseClosed wraps an error of the websocket itself: the peer left, or the server closed the socket. A session that
// ends on one ended as sockets do; any other error is the client breaking the protocol.
type noiseClosed struct{ error }

func (c noiseClosed) Unwrap() error { return c.error }

// Is reports a closed socket as ErrLoginClosed: a write that fails on one went to a companion that may never read it,
// so a replay serves it again on the next login.
func (noiseClosed) Is(target error) bool { return target == ErrLoginClosed }

// noiseState is the server's handshake: whatsmeow's, and beside it a copy of the chaining key, NoiseHandshake's
// unexported salt, which its Finish splits only as the client does. Each mix updates it as MixIntoKey does.
type noiseState struct {
	*socket.NoiseHandshake
	salt []byte
}

func newNoiseState() *noiseState {
	state := &noiseState{NoiseHandshake: socket.NewNoiseHandshake(), salt: []byte(socket.NoiseStartPattern)}
	state.Start(socket.NoiseStartPattern, socket.WAConnHeader) // the pattern is a hash's size, so it is the first salt
	return state
}

// mix mixes the secret that private and the client's public key share into both keys: whatsmeow's and the chaining
// key beside it. The secret is computed once, here, as whatsmeow's MixSharedSecretIntoKey computes it.
func (state *noiseState) mix(private *[32]byte, public []byte) error {
	secret, err := agreePairingSecret(private[:], public)
	if err != nil {
		return err
	}
	state.salt = hkdfutil.SHA256(secret, state.salt, nil, 32)
	return state.MixIntoKey(secret)
}

// split gives the transport keys, as whatsmeow's NoiseHandshake.Finish does: the client writes with the first and
// reads with the second, so the server sends with the second.
func (state *noiseState) split() (send, receive cipher.AEAD, err error) {
	keys := hkdfutil.SHA256(nil, state.salt, nil, 64)
	if send, err = gcmutil.Prepare(keys[32:]); err != nil {
		return nil, nil, err
	}
	receive, err = gcmutil.Prepare(keys[:32])
	return send, receive, err
}

// answerNoiseHandshake runs the server side of the Noise XX handshake and returns the keys that encrypt what the server
// sends and decrypt what it receives, and the client's login payload.
func (s *Server) answerNoiseHandshake(frames *noiseFrameConn) (cipher.AEAD, cipher.AEAD, *waWa6.ClientPayload, error) {
	var hello waWa6.HandshakeMessage
	if err := frames.readProto(&hello); err != nil {
		return nil, nil, nil, err
	}
	clientEphemeral := hello.GetClientHello().GetEphemeral()
	state := newNoiseState()
	ephemeral := keys.NewKeyPair()
	state.Authenticate(clientEphemeral)
	state.Authenticate(ephemeral.Pub[:])
	if err := state.mix(ephemeral.Priv, clientEphemeral); err != nil {
		return nil, nil, nil, err
	}
	staticCipher := state.Encrypt(s.static.Pub[:])
	if err := state.mix(s.static.Priv, clientEphemeral); err != nil {
		return nil, nil, nil, err
	}
	err := frames.writeProto(&waWa6.HandshakeMessage{ServerHello: &waWa6.HandshakeMessage_ServerHello{
		Ephemeral: ephemeral.Pub[:], Static: staticCipher, Payload: state.Encrypt(s.makeCertificate()),
	}})
	if err != nil {
		return nil, nil, nil, err
	}
	var finish waWa6.HandshakeMessage
	if err := frames.readProto(&finish); err != nil {
		return nil, nil, nil, err
	}
	clientStatic, err := state.Decrypt(finish.GetClientFinish().GetStatic())
	if err != nil {
		return nil, nil, nil, err
	}
	if err := state.mix(ephemeral.Priv, clientStatic); err != nil {
		return nil, nil, nil, err
	}
	payloadBytes, err := state.Decrypt(finish.GetClientFinish().GetPayload())
	if err != nil {
		return nil, nil, nil, err
	}
	var payload waWa6.ClientPayload
	if err := proto.Unmarshal(payloadBytes, &payload); err != nil {
		return nil, nil, nil, err
	}
	send, receive, err := state.split()
	return send, receive, &payload, err
}

// certificateValidity is how long either side of the handshake the player's certificates are valid, which whatsmeow's
// handshake checks: wide enough that a client's clock a little off from the player's still trusts them.
const certificateValidity = time.Hour

// makeCertificate is the chain the client checks against whatsmeow.WACertPubKey: an intermediate the test root signs,
// and a leaf, signed by the intermediate, naming the server's static key, each valid certificateValidity either side
// of now.
func (s *Server) makeCertificate() []byte {
	now := time.Now()
	notBefore, notAfter := uint64(now.Add(-certificateValidity).Unix()), uint64(now.Add(certificateValidity).Unix())
	details := func(serial, issuer uint32, key *[32]byte) []byte {
		encoded, err := proto.Marshal(&waCert.CertChain_NoiseCertificate_Details{
			Serial: proto.Uint32(serial), IssuerSerial: proto.Uint32(issuer), Key: key[:],
			NotBefore: proto.Uint64(notBefore), NotAfter: proto.Uint64(notAfter),
		})
		if err != nil {
			s.reporter.ReportError("player: %v", err)
		}
		return encoded
	}
	intermediate := details(1, whatsmeow.WACertIssuerSerial, s.intermediate.Pub)
	leaf := details(2, 1, s.static.Pub)
	chain, err := proto.Marshal(&waCert.CertChain{
		Intermediate: &waCert.CertChain_NoiseCertificate{Details: intermediate, Signature: signParts(root, intermediate)},
		Leaf:         &waCert.CertChain_NoiseCertificate{Details: leaf, Signature: signParts(s.intermediate, leaf)},
	})
	if err != nil {
		s.reporter.ReportError("player: %v", err)
	}
	return chain
}

// noiseFrameConn reads and writes WhatsApp's frames on the websocket: a 3-byte length before each, and the client's
// connection header before its first. It is the server's side of whatsmeow's socket.FrameSocket.
type noiseFrameConn struct {
	conn      *websocket.Conn
	ctx       context.Context
	sawHeader bool
	pending   []byte
}

func (frames *noiseFrameConn) read() ([]byte, error) {
	for {
		if len(frames.pending) >= socket.FrameLengthSize {
			length := int(frames.pending[0])<<16 | int(frames.pending[1])<<8 | int(frames.pending[2])
			if len(frames.pending) >= socket.FrameLengthSize+length {
				frame := frames.pending[socket.FrameLengthSize : socket.FrameLengthSize+length]
				frames.pending = frames.pending[socket.FrameLengthSize+length:]
				return frame, nil
			}
		}
		_, data, err := frames.conn.Read(frames.ctx)
		if err != nil {
			return nil, noiseClosed{err}
		}
		if !frames.sawHeader {
			if len(data) < len(socket.WAConnHeader) || string(data[:len(socket.WAConnHeader)]) != string(socket.WAConnHeader) {
				return nil, errors.New("the client's first frame has no WhatsApp connection header")
			}
			frames.sawHeader, data = true, data[len(socket.WAConnHeader):]
		}
		frames.pending = append(frames.pending, data...)
	}
}

// write writes each frame, all in one websocket message.
func (frames *noiseFrameConn) write(each ...[]byte) error {
	var whole []byte
	for _, frame := range each {
		whole = append(append(whole, byte(len(frame)>>16), byte(len(frame)>>8), byte(len(frame))), frame...)
	}
	if err := frames.conn.Write(frames.ctx, websocket.MessageBinary, whole); err != nil {
		return noiseClosed{err}
	}
	return nil
}

func (frames *noiseFrameConn) readProto(message proto.Message) error {
	frame, err := frames.read()
	if err != nil {
		return err
	}
	return proto.Unmarshal(frame, message)
}

func (frames *noiseFrameConn) writeProto(message proto.Message) error {
	encoded, err := proto.Marshal(message)
	if err != nil {
		return err
	}
	return frames.write(encoded)
}

// noiseTransport carries binary XML nodes in AES-GCM frames, each direction with its own key and counter.
type noiseTransport struct {
	frames                  *noiseFrameConn
	send, receive           cipher.AEAD
	sendCount, receiveCount uint32
	writeMu                 sync.Mutex
	lost                    atomic.Bool // a write found the socket closed, before the session's read may have
}

func (transport *noiseTransport) read() (*waBinary.Node, error) {
	frame, err := transport.frames.read()
	if err != nil {
		return nil, err
	}
	plain, err := transport.receive.Open(nil, makeNoiseIV(transport.receiveCount), frame, nil)
	transport.receiveCount++
	if err != nil {
		return nil, err
	}
	unpacked, err := waBinary.Unpack(plain)
	if err != nil {
		return nil, err
	}
	return waBinary.Unmarshal(unpacked)
}

func (transport *noiseTransport) write(node waBinary.Node) error {
	transport.writeMu.Lock()
	defer transport.writeMu.Unlock()
	encoded, err := waBinary.Marshal(node)
	if err != nil {
		return err
	}
	sealed := transport.send.Seal(nil, makeNoiseIV(transport.sendCount), encoded, nil)
	transport.sendCount++
	err = transport.frames.write(sealed)
	if err != nil {
		transport.lost.Store(true)
	}
	return err
}

// makeNoiseIV is a frame's nonce, its counter big-endian at the end, a copy of whatsmeow's unexported
// socket.generateIV.
func makeNoiseIV(count uint32) []byte {
	iv := make([]byte, 12)
	binary.BigEndian.PutUint32(iv[8:], count)
	return iv
}
