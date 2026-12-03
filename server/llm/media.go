package llm

import (
	"telephone.computer/shared/sensitive"
)

// Media to text (RFC §7.5 step 2), ported from v1's vision.ts and transcription.ts: an image's printed text through
// describe_media, a voice note's words through transcription. The bytes go to OpenAI as they came, unparsed (RFC
// §7.4); only an image's first bytes are matched against its claimed type.

// ChooseMediaTask returns the task that reads an attachment of mediaType: DescribeMedia for an image whose bytes start
// like its type, within ImageBytesMax; Transcribe for audio of a type transcription takes, within AudioBytesMax and
// AudioSecondsMax, seconds being its length as the device reported it or 0 when unknown; or "" for media no model
// reads. DescribeImage and TranscribeAudio take only media it routes to them.
func ChooseMediaTask(mediaType string, media sensitive.Media, seconds float64) Task {
	if media.CountBytes() == 0 {
		return ""
	}
	if image := mapImageType(media); image != "" && image == mediaType && media.CountBytes() <= ImageBytesMax {
		return DescribeMedia
	}
	if formatAudioFile(mediaType) != "" && media.CountBytes() <= AudioBytesMax && seconds >= 0 && seconds <= AudioSecondsMax {
		return Transcribe
	}
	return ""
}
