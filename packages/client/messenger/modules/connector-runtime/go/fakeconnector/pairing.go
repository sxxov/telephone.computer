//go:build fakeconnector

package fakeconnector

import (
	"context"
	"fmt"
	"regexp"
	"strings"
	"time"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
)

// The international number shape WhatsApp's pairing accepts.
var phoneNumber = regexp.MustCompile(`^\+[1-9][0-9]{6,14}$`)

// pairing is one phone-code login, with WhatsApp's step and field ids so the
// runtime drives it exactly as it drives WhatsApp's.
type pairing struct {
	network *Network
	user    *bridgev2.User
	phone   string
}

var (
	_ bridgev2.LoginProcessUserInput      = (*pairing)(nil)
	_ bridgev2.LoginProcessDisplayAndWait = (*pairing)(nil)
)

func (login *pairing) Start(context.Context) (*bridgev2.LoginStep, error) {
	return &bridgev2.LoginStep{
		Type:   bridgev2.LoginStepTypeUserInput,
		StepID: wa.LoginStepIDPhoneNumber,
		UserInputParams: &bridgev2.LoginUserInputParams{
			Fields: []bridgev2.LoginInputDataField{{
				Type: bridgev2.LoginInputFieldTypePhoneNumber, ID: "phone_number",
				Name: "Phone number", Description: "Any phone number in international format",
			}},
		},
	}, nil
}

func (login *pairing) SubmitUserInput(_ context.Context, input map[string]string) (*bridgev2.LoginStep, error) {
	number := input["phone_number"]
	if !phoneNumber.MatchString(number) {
		return nil, wa.ErrPhoneNumberIsNotInternational
	}
	login.phone = strings.TrimPrefix(number, "+")
	return &bridgev2.LoginStep{
		Type:         bridgev2.LoginStepTypeDisplayAndWait,
		StepID:       wa.LoginStepIDCode,
		Instructions: "The fake phone accepts this code by itself",
		DisplayAndWaitParams: &bridgev2.LoginDisplayAndWaitParams{
			Type: bridgev2.LoginDisplayTypeCode, Data: PairingCode,
		},
	}, nil
}

// Wait accepts the code after the pairing delay, saves the login and
// connects it, as WhatsApp's login does once the phone confirms.
func (login *pairing) Wait(ctx context.Context) (*bridgev2.LoginStep, error) {
	if login.phone == "" {
		return nil, fmt.Errorf("fake pairing has no phone number")
	}
	timer := time.NewTimer(login.network.PairingDelay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-timer.C:
	}
	saved, err := login.user.NewLogin(ctx, &database.UserLogin{
		ID:         networkid.UserLoginID(login.phone),
		RemoteName: "+" + login.phone,
		Metadata:   &LoginMetadata{PairedAt: login.network.Now().UnixMilli()},
	}, &bridgev2.NewLoginParams{DeleteOnConflict: true})
	if err != nil {
		return nil, fmt.Errorf("save fake login: %w", err)
	}
	saved.Client.Connect(saved.Log.WithContext(login.network.bridge.BackgroundCtx))
	return &bridgev2.LoginStep{
		Type:         bridgev2.LoginStepTypeComplete,
		StepID:       wa.LoginStepIDComplete,
		Instructions: "Paired with the fake source",
		CompleteParams: &bridgev2.LoginCompleteParams{
			UserLoginID: saved.ID, UserLogin: saved,
		},
	}, nil
}

func (login *pairing) Cancel() {}
