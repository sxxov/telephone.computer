package sync

import (
	"telephone.computer/shared/gen/api"
	"telephone.computer/shared/window"
)

type row struct {
	Status api.Status `json:"STATUS_SENT"` // a struct tag is not a value
}

func Bad(status api.Status, n int) (string, bool) {
	if status == 3 { // want `compares a generated enum with a literal`
		return "/api.v1.StateService/GetState", true // want `spells out api.StateServiceGetStateProcedure`
	}
	_ = api.Status(3)             // want `converts a literal to a generated enum`
	_ = n > 500                   // want `spells out window.MessagesMax`
	return "STATUS_SENT", n == 2 // want `spells out api.Status_STATUS_SENT`
}

func Good(status api.Status, n int) (string, bool) {
	if status == api.Status_STATUS_SENT {
		return api.StateServiceGetStateProcedure, true
	}
	_ = n > window.MessagesMax
	_ = n > 8 // below the floor: an everyday number, though ContextMessages is 8
	return "sent", status != api.Status_STATUS_UNSPECIFIED
}
