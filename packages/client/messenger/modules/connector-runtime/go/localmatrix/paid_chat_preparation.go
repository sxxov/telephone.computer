package localmatrix

import (
	"context"
	"database/sql"
	"errors"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"unicode/utf8"
)

type PaidPreparationScope struct {
	Version           int    `json:"version"`
	ControlOrigin     string `json:"controlOrigin"`
	ActorID           string `json:"actorId"`
	InstallationID    string `json:"installationId"`
	RegistrationID    string `json:"registrationId"`
	SourceLinkID      string `json:"sourceLinkId"`
	OwnerConnectionID string `json:"ownerConnectionId"`
	ConnectionID      string `json:"connectionId"`
	Network           string `json:"network"`
	AccountID         string `json:"accountId"`
	LinkEpoch         string `json:"linkEpoch"`
	GroupID           string `json:"groupId"`
	PortalID          string `json:"portalId"`
	AccessRevision    int64  `json:"accessRevision"`
	RuleRevision      int64  `json:"ruleRevision"`
	SelectionMode     string `json:"selectionMode"`
	AssignmentID      string `json:"assignmentId"`
	AssignmentEpoch   int64  `json:"assignmentEpoch"`
}

type PaidPreparationWindow struct {
	Window             UploadWindow
	Selected, Deferred int64
	members            []UploadWindowMember
}

type PaidPreparation struct {
	Kind                    string
	ScopeID, CursorSequence int64
	Window                  *PaidPreparationWindow
	Continuation            *PaidUploadContinuation
}

var ErrPaidPreparation = errors.New("local paid preparation coverage is unknown")

func (scope PaidPreparationScope) Validate() error {
	for _, value := range []string{scope.ActorID, scope.InstallationID, scope.RegistrationID, scope.SourceLinkID, scope.OwnerConnectionID, scope.GroupID, scope.AssignmentID} {
		if !preparationText(value, 1024) {
			return errors.New("invalid preparation identity")
		}
	}
	if !preparationText(scope.ControlOrigin, 512) || !preparationText(scope.AccountID, 256) || !preparationText(scope.PortalID, 256) ||
		scope.Version != 1 || scope.Network != "whatsapp" || !uploadWindowHex(scope.ConnectionID, 48) || !uploadWindowHex(scope.LinkEpoch, 48) ||
		(scope.SelectionMode != "all" && scope.SelectionMode != "explicit") {
		return errors.New("invalid preparation scope")
	}
	for _, revision := range []int64{scope.AccessRevision, scope.RuleRevision, scope.AssignmentEpoch} {
		if revision < 0 || revision > 9007199254740991 {
			return errors.New("invalid preparation revision")
		}
	}
	origin, err := url.Parse(scope.ControlOrigin)
	if err != nil || origin.User != nil || origin.Hostname() == "" || strings.HasSuffix(origin.Host, ":") || origin.Path != "" || origin.RawQuery != "" || origin.ForceQuery || origin.Fragment != "" ||
		origin.Scheme+"://"+origin.Host != scope.ControlOrigin || strings.ToLower(origin.Host) != origin.Host ||
		(origin.Scheme != "https" && !(origin.Scheme == "http" && (origin.Hostname() == "localhost" || origin.Hostname() == "127.0.0.1"))) {
		return errors.New("invalid preparation origin")
	}
	if port := origin.Port(); port != "" {
		number, err := strconv.ParseUint(port, 10, 16)
		if err != nil || strconv.FormatUint(number, 10) != port || (origin.Scheme == "https" && number == 443) || (origin.Scheme == "http" && number == 80) {
			return errors.New("invalid preparation origin port")
		}
	}
	host := origin.Hostname()
	for _, character := range host {
		if character > 127 {
			return errors.New("noncanonical preparation origin host")
		}
	}
	last := host[strings.LastIndex(host, ".")+1:]
	ipLike := strings.Contains(host, ":") || (last != "" && strings.Trim(last, "0123456789") == "") ||
		(strings.HasPrefix(last, "0x") && len(last) > 2 && strings.Trim(last[2:], "0123456789abcdef") == "")
	if ipLike {
		address, err := netip.ParseAddr(host)
		if err != nil || address.String() != host {
			return errors.New("noncanonical preparation origin address")
		}
	}
	return nil
}

func preparationText(value string, bound int) bool {
	return value != "" && len(value) <= bound && utf8.ValidString(value) && !strings.ContainsRune(value, '\x00')
}

// Both native operations use their caller-owned snapshot, including persisted
// login custody and historical first-pairing lineage. No outer DB query occurs.
func (store *Store) ReadWhatsAppPreparationEpoch(ctx context.Context, txn *sql.Tx, accountID string) (string, error) {
	if validateUploadWindowScope("whatsapp", accountID) != nil {
		return "", ErrPaidPreparation
	}
	var epoch sql.NullString
	err := txn.QueryRowContext(ctx, `SELECT CASE WHEN length(CAST(lineage.epoch AS BLOB))=48 THEN lineage.epoch END
   FROM local_account_lineage AS lineage INNER JOIN user_login AS login
   ON login.bridge_id=lineage.bridge_id AND login.user_mxid=lineage.owner_id AND login.id=lineage.account_id
   WHERE lineage.network='whatsapp' AND lineage.account_id=? AND lineage.bridge_id='`+WhatsAppBridgeID+`'
   AND lineage.owner_id=? AND lineage.connection_id=?`, accountID, OwnerID, store.connectionID).Scan(&epoch)
	if err != nil || !epoch.Valid || !uploadWindowHex(epoch.String, 48) {
		return "", ErrPaidPreparation
	}
	return epoch.String, nil
}

const preparationScopeColumns = `CASE WHEN typeof(scope_id)='integer' THEN scope_id ELSE 0 END,
 CASE WHEN length(CAST(control_origin AS BLOB))<=512 THEN control_origin END,
 CASE WHEN length(CAST(actor_id AS BLOB))<=1024 THEN actor_id END,
 CASE WHEN length(CAST(installation_id AS BLOB))<=1024 THEN installation_id END,
 CASE WHEN length(CAST(registration_id AS BLOB))<=1024 THEN registration_id END,
 CASE WHEN length(CAST(source_link_id AS BLOB))<=1024 THEN source_link_id END,
 CASE WHEN length(CAST(owner_connection_id AS BLOB))<=1024 THEN owner_connection_id END,
 CASE WHEN length(CAST(local_connection_id AS BLOB))<=48 THEN local_connection_id END,
 CASE WHEN length(CAST(network AS BLOB))<=256 THEN network END,
 CASE WHEN length(CAST(account_id AS BLOB))<=256 THEN account_id END,
 CASE WHEN length(CAST(link_epoch AS BLOB))<=48 THEN link_epoch END,
 CASE WHEN length(CAST(group_id AS BLOB))<=1024 THEN group_id END,
 CASE WHEN length(CAST(portal_id AS BLOB))<=256 THEN portal_id END,
 CASE WHEN typeof(group_access_revision)='integer' THEN group_access_revision ELSE -1 END,
 CASE WHEN typeof(selection_revision)='integer' THEN selection_revision ELSE -1 END,
 CASE WHEN length(CAST(selection_mode AS BLOB))<=8 THEN selection_mode END,
 CASE WHEN length(CAST(assignment_id AS BLOB))<=1024 THEN assignment_id END,
 CASE WHEN typeof(assignment_epoch)='integer' THEN assignment_epoch ELSE -1 END,
 CASE WHEN typeof(cursor_sequence)='integer' THEN cursor_sequence ELSE -1 END`

func preparationDisposition(scope PaidPreparationScope, member UploadWindowMember) string {
	if member.LinkEpoch == nil || *member.LinkEpoch != scope.LinkEpoch {
		return "deferred_lineage"
	}
	if member.PortalID != scope.PortalID {
		return "deferred_other_chat"
	}
	return "selected_candidate"
}

func verifyPreparationWindow(ctx context.Context, txn *sql.Tx, scope PaidPreparationScope, scopeID, windowID int64) (PaidPreparationWindow, error) {
	var after, through, count int64
	var digest sql.NullString
	err := txn.QueryRowContext(ctx, `SELECT
   CASE WHEN typeof(after_sequence)='integer' THEN after_sequence ELSE -1 END,
   CASE WHEN typeof(through_sequence)='integer' THEN through_sequence ELSE -1 END,
   CASE WHEN typeof(member_count)='integer' THEN member_count ELSE -1 END,
   CASE WHEN length(CAST(identity_digest AS BLOB))<=64 THEN identity_digest END
   FROM local_paid_prep_window WHERE scope_id=? AND window_id=?`, scopeID, windowID).Scan(&after, &through, &count, &digest)
	if err != nil {
		return PaidPreparationWindow{}, ErrPaidPreparation
	}
	window, err := scanUploadWindow(txn.QueryRowContext(ctx, `SELECT `+uploadWindowSummaryColumns+` FROM local_upload_window
   WHERE window_id=? AND connection_id=? AND network=? AND account_id=?`, windowID, scope.ConnectionID, scope.Network, scope.AccountID))
	if err != nil || !digest.Valid || after != window.AfterSequence || through != window.ThroughSequence || count != window.MemberCount || digest.String != window.IdentityDigest {
		return PaidPreparationWindow{}, ErrPaidPreparation
	}
	members, err := verifyUploadWindow(ctx, txn, window)
	if err != nil {
		return PaidPreparationWindow{}, err
	}
	rows, err := txn.QueryContext(ctx, `SELECT
   CASE WHEN typeof(sequence)='integer' THEN sequence ELSE -1 END,
   CASE WHEN length(CAST(kind AS BLOB))<=7 THEN kind END,
   CASE WHEN length(CAST(event_id AS BLOB))<=256 THEN event_id END,
   CASE WHEN length(CAST(disposition AS BLOB))<=32 THEN disposition END
   FROM local_paid_prep_member WHERE scope_id=? AND window_id=? ORDER BY sequence LIMIT 101`, scopeID, windowID)
	if err != nil {
		return PaidPreparationWindow{}, err
	}
	defer rows.Close()
	result := PaidPreparationWindow{Window: window, members: members}
	index := 0
	for rows.Next() {
		var sequence int64
		var kind, eventID, disposition sql.NullString
		if rows.Scan(&sequence, &kind, &eventID, &disposition) != nil || index >= len(members) || !kind.Valid || !eventID.Valid || !disposition.Valid {
			return PaidPreparationWindow{}, ErrPaidPreparation
		}
		member := members[index]
		if sequence != member.Sequence || kind.String != member.Kind || eventID.String != member.EventID || disposition.String != preparationDisposition(scope, member) {
			return PaidPreparationWindow{}, ErrPaidPreparation
		}
		if disposition.String == "selected_candidate" {
			result.Selected++
		} else {
			result.Deferred++
		}
		index++
	}
	if rows.Err() != nil || index != len(members) {
		return PaidPreparationWindow{}, ErrPaidPreparation
	}
	return result, nil
}

func (store *Store) PreparePaidChatWindow(ctx context.Context, txn *sql.Tx, scope PaidPreparationScope, expectedAfter int64) (PaidPreparation, error) {
	if scope.Validate() != nil || scope.ConnectionID != store.connectionID || expectedAfter < 0 || txn == nil {
		return PaidPreparation{}, ErrPaidPreparation
	}
	epoch, err := store.ReadWhatsAppPreparationEpoch(ctx, txn, scope.AccountID)
	if err != nil || epoch != scope.LinkEpoch {
		return PaidPreparation{}, ErrPaidPreparation
	}
	_, err = txn.ExecContext(ctx, `INSERT INTO local_paid_prep_scope
   (control_origin,actor_id,installation_id,registration_id,source_link_id,owner_connection_id,local_connection_id,
   network,account_id,link_epoch,group_id,portal_id,group_access_revision,selection_revision,selection_mode,assignment_id,assignment_epoch)
   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
   ON CONFLICT (control_origin,actor_id,installation_id,source_link_id,group_id,portal_id,group_access_revision,selection_revision,assignment_id,assignment_epoch) DO NOTHING`,
		scope.ControlOrigin, scope.ActorID, scope.InstallationID, scope.RegistrationID, scope.SourceLinkID, scope.OwnerConnectionID, scope.ConnectionID,
		scope.Network, scope.AccountID, scope.LinkEpoch, scope.GroupID, scope.PortalID, scope.AccessRevision, scope.RuleRevision, scope.SelectionMode, scope.AssignmentID, scope.AssignmentEpoch)
	if err != nil {
		return PaidPreparation{}, err
	}
	saved := PaidPreparationScope{Version: 1}
	result := PaidPreparation{}
	err = txn.QueryRowContext(ctx, `SELECT `+preparationScopeColumns+` FROM local_paid_prep_scope
   WHERE control_origin=? AND actor_id=? AND installation_id=? AND source_link_id=? AND group_id=? AND portal_id=?
   AND group_access_revision=? AND selection_revision=? AND assignment_id=? AND assignment_epoch=?`,
		scope.ControlOrigin, scope.ActorID, scope.InstallationID, scope.SourceLinkID, scope.GroupID, scope.PortalID, scope.AccessRevision, scope.RuleRevision, scope.AssignmentID, scope.AssignmentEpoch).Scan(
		&result.ScopeID, &saved.ControlOrigin, &saved.ActorID, &saved.InstallationID, &saved.RegistrationID, &saved.SourceLinkID, &saved.OwnerConnectionID, &saved.ConnectionID,
		&saved.Network, &saved.AccountID, &saved.LinkEpoch, &saved.GroupID, &saved.PortalID, &saved.AccessRevision, &saved.RuleRevision, &saved.SelectionMode, &saved.AssignmentID, &saved.AssignmentEpoch, &result.CursorSequence)
	if err != nil || result.ScopeID <= 0 || saved != scope || saved.Validate() != nil || result.CursorSequence < 0 {
		return PaidPreparation{}, ErrPaidPreparation
	}
	var headID, headThrough int64
	err = txn.QueryRowContext(ctx, `SELECT CASE WHEN typeof(window_id)='integer' THEN window_id ELSE -1 END,
   CASE WHEN typeof(through_sequence)='integer' THEN through_sequence ELSE -1 END FROM local_paid_prep_window
   WHERE scope_id=? ORDER BY through_sequence DESC LIMIT 1`, result.ScopeID).Scan(&headID, &headThrough)
	if (result.CursorSequence == 0 && !errors.Is(err, sql.ErrNoRows)) ||
		(result.CursorSequence > 0 && (err != nil || headID <= 0 || headThrough != result.CursorSequence)) || expectedAfter > result.CursorSequence {
		return PaidPreparation{}, ErrPaidPreparation
	}
	if expectedAfter > 0 {
		var previousID int64
		if txn.QueryRowContext(ctx, `SELECT window_id FROM local_paid_prep_window WHERE scope_id=? AND through_sequence=?`, result.ScopeID, expectedAfter).Scan(&previousID) != nil {
			return PaidPreparation{}, ErrPaidPreparation
		}
		previous, err := verifyPreparationWindow(ctx, txn, scope, result.ScopeID, previousID)
		if err != nil || previous.Window.ThroughSequence != expectedAfter {
			return PaidPreparation{}, ErrPaidPreparation
		}
		coverage, err := store.readPaidReceiptCoverage(ctx, txn, scope, result.ScopeID, previous)
		if err != nil {
			return PaidPreparation{}, err
		}
		if coverage.continuation.Kind != "complete" {
			frontier := coverage.continuation.SubsetAfter
			if coverage.continuation.Kind != "ready" || coverage.blockingReason(frontier, expectedAfter) != "" {
				return PaidPreparation{}, ErrPaidPreparation
			}
			for _, interval := range coverage.intervals {
				if interval.accepted && interval.through > frontier {
					return PaidPreparation{}, ErrPaidPreparation
				}
			}
			for _, member := range previous.members {
				if member.Sequence <= frontier {
					continue
				}
				_, disposition, err := readPaidUploadObservation(ctx, txn, scope, member)
				if err != nil {
					return PaidPreparation{}, err
				}
				if disposition == "eligible" {
					return PaidPreparation{}, ErrPaidPreparation
				}
			}
		}
	}
	if expectedAfter < result.CursorSequence {
		var replayID int64
		err = txn.QueryRowContext(ctx, `SELECT CASE WHEN typeof(window_id)='integer' THEN window_id ELSE -1 END FROM local_paid_prep_window WHERE scope_id=? AND after_sequence=?`, result.ScopeID, expectedAfter).Scan(&replayID)
		if err != nil || replayID <= 0 {
			return PaidPreparation{}, ErrPaidPreparation
		}
		window, err := verifyPreparationWindow(ctx, txn, scope, result.ScopeID, replayID)
		if err != nil || window.Window.AfterSequence != expectedAfter || window.Window.ThroughSequence > result.CursorSequence {
			return PaidPreparation{}, ErrPaidPreparation
		}
		result.Kind, result.Window = "replayed", &window
		coverage, err := store.readPaidReceiptCoverage(ctx, txn, scope, result.ScopeID, window)
		if err != nil {
			return PaidPreparation{}, err
		}
		result.Continuation = &coverage.continuation
		return result, nil
	}
	if result.CursorSequence > 0 {
		if _, err := verifyPreparationWindow(ctx, txn, scope, result.ScopeID, headID); err != nil {
			return PaidPreparation{}, err
		}
	}
	window, members, err := store.openUploadWindowTx(ctx, txn, scope.Network, scope.AccountID, expectedAfter)
	if err != nil {
		return PaidPreparation{}, err
	}
	if window == nil {
		result.Kind = "empty"
		return result, nil
	}
	_, err = txn.ExecContext(ctx, `INSERT INTO local_paid_prep_window(scope_id,window_id,after_sequence,through_sequence,member_count,identity_digest)
   VALUES (?,?,?,?,?,?)`, result.ScopeID, window.ID, window.AfterSequence, window.ThroughSequence, window.MemberCount, window.IdentityDigest)
	if err != nil {
		return PaidPreparation{}, err
	}
	prepared := PaidPreparationWindow{Window: *window, members: members}
	for _, member := range members {
		disposition := preparationDisposition(scope, member)
		_, err = txn.ExecContext(ctx, `INSERT INTO local_paid_prep_member(scope_id,window_id,sequence,kind,event_id,disposition) VALUES (?,?,?,?,?,?)`, result.ScopeID, window.ID, member.Sequence, member.Kind, member.EventID, disposition)
		if err != nil {
			return PaidPreparation{}, err
		}
		if disposition == "selected_candidate" {
			prepared.Selected++
		} else {
			prepared.Deferred++
		}
	}
	updated, err := txn.ExecContext(ctx, `UPDATE local_paid_prep_scope SET cursor_sequence=? WHERE scope_id=? AND cursor_sequence=?`, window.ThroughSequence, result.ScopeID, expectedAfter)
	if err != nil {
		return PaidPreparation{}, err
	}
	changed, err := updated.RowsAffected()
	if err != nil || changed != 1 {
		return PaidPreparation{}, ErrPaidPreparation
	}
	result.Kind, result.CursorSequence, result.Window = "prepared", window.ThroughSequence, &prepared
	coverage, err := store.readPaidReceiptCoverage(ctx, txn, scope, result.ScopeID, prepared)
	if err != nil {
		return PaidPreparation{}, err
	}
	result.Continuation = &coverage.continuation
	return result, nil
}
