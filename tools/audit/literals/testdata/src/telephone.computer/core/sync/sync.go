package sync

import (
	"strconv"

	"telephone.computer/shared/gen/api"
	"telephone.computer/shared/window"
)

type row struct {
	Status api.Status `json:"STATUS_SENT"` // a struct tag is not a value
}

// MessagesMax declares a schema bound again, under a name of its own.
const MessagesMax = 500 // want `spells out api.UploadWindowRequest_MessagesMaxItems: name the limit`

// batch holds a bound's value, but is not named for its field.
const batch = 500

func Bad(status api.Status, n int) (string, bool) {
	if status == 3 { // want `compares a generated enum with a literal`
		return "/api.v1.StateService/GetState", true // want `spells out api.StateServiceGetStateProcedure`
	}
	_ = api.Status(3)             // want `converts a literal to a generated enum`
	_ = n > 500                   // want `spells out api.UploadWindowRequest_MessagesMaxItems: name the limit`
	_ = n == 64                   // want `spells out api.RegisteredChat_ChatKeyLen or api.SpaceServiceCreateRequest_NameMaxLen`
	_ = n > 24_000                // want `spells out window.TokensMax: name the limit`
	return "STATUS_SENT", n == 2 // want `spells out api.Status_STATUS_SENT`
}

func Good(status api.Status, n int, s string) (string, bool) {
	if status == api.Status_STATUS_SENT {
		return api.StateServiceGetStateProcedure, true
	}
	_ = n > api.UploadWindowRequest_MessagesMaxItems
	_ = n > window.TokensMax
	_ = n > 8 // below the floor: an everyday number, though ContextMessages is 8
	_, _ = strconv.ParseInt(s, 10, 64) // an argument: a bit size, though two bounds are 64
	_ = n * 500                        // arithmetic, not a bound
	return "sent", status != api.Status_STATUS_UNSPECIFIED && batch > 0
}
