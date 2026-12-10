package service

import (
	"context"
	"errors"
	"fmt"
	"log"
	"strings"
	"time"

	"github.com/nibbl-menu/nibbl/internal/auth"
	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
)

const (
	inviteTTL      = 7 * 24 * time.Hour
	inviteCooldown = time.Minute
)

// Invite is one emailed invitation link. Only the SHA-256 of the token is stored.
type Invite struct {
	ID           primitive.ObjectID `bson:"_id"`
	RestaurantID primitive.ObjectID `bson:"restaurantId"`
	StaffID      primitive.ObjectID `bson:"staffId"`
	InvitedBy    primitive.ObjectID `bson:"invitedBy"`
	TokenHash    string             `bson:"tokenHash"`
	ExpiresAt    time.Time          `bson:"expiresAt"`
	UsedAt       *time.Time         `bson:"usedAt,omitempty"`
	CreatedAt    time.Time          `bson:"createdAt"`
}

// StaffSaved is a saved team member. DevLink is the invitation link, returned
// only in development, where email isn't delivered.
type StaffSaved struct {
	model.Staff
	DevLink string `json:"devLink,omitempty"`
}

// InviteView is what the invitation page shows before someone accepts.
type InviteView struct {
	Restaurant   string    `json:"restaurant"`
	LogoURL      string    `json:"logoUrl,omitempty"`
	BrandColor   string    `json:"brandColor,omitempty"`
	BrandAccent  string    `json:"brandAccent,omitempty"`
	BrandSurface string    `json:"brandSurface,omitempty"`
	Name         string    `json:"name"`
	Email        string    `json:"email"`
	Role         string    `json:"role"`
	InvitedBy    string    `json:"invitedBy"`
	ExpiresAt    time.Time `json:"expiresAt"`
}

// AcceptInput is what someone sends to join a team.
type AcceptInput struct {
	Password    string `json:"password"`
	AcceptTerms bool   `json:"acceptTerms"`
	Newsletter  bool   `json:"newsletter"`
}

var errInviteGone = E(410, "This invitation has expired or was already used. Ask whoever invited you to send a new one.")

// issueInvite makes a fresh link for a pending team member, retires any older
// ones, and emails it. by is who the email says the invite is from.
func (s *Service) issueInvite(ctx context.Context, st model.Staff, by model.Staff) (string, error) {
	now := s.now()
	if _, err := s.c("staff_invites").UpdateMany(ctx,
		bson.M{"staffId": st.ID, "usedAt": bson.M{"$exists": false}},
		bson.M{"$set": bson.M{"usedAt": now}}); err != nil {
		return "", err
	}
	token := auth.RandomHex(32)
	inv := Invite{
		ID: primitive.NewObjectID(), RestaurantID: st.RestaurantID, StaffID: st.ID, InvitedBy: by.ID,
		TokenHash: resetHash(token), ExpiresAt: now.Add(inviteTTL), CreatedAt: now,
	}
	if _, err := s.c("staff_invites").InsertOne(ctx, inv); err != nil {
		return "", err
	}
	link := fmt.Sprintf("%s/invite?token=%s", s.Cfg.AppBaseURL, token)
	inviter := person(by)
	if inviter.Name == "" {
		inviter.Name = "Your restaurant's owner"
	}
	msg := s.brand().StaffInvite(person(st), s.restaurantName(ctx, st.RestaurantID), s.roleName(ctx, st), st.Role, inviter, link, inv.ExpiresAt)
	if err := s.sendEmail(ctx, st, msg, inv.ID.Hex()); err != nil {
		return link, E(502, fmt.Sprintf("%s is on the team, but we couldn't send the invitation email. Try Resend invite in a minute.", st.Name))
	}
	return link, nil
}

// devLink returns link only where email isn't delivered (development).
func (s *Service) devLink(link string) string {
	if s.Cfg.DevReturnOTP {
		return link
	}
	return ""
}

// pendingMember loads a team member with an open invitation that actor may manage.
func (s *Service) pendingMember(ctx context.Context, actor Actor, id primitive.ObjectID) (model.Staff, error) {
	var st model.Staff
	err := s.c("staff").FindOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID}).Decode(&st)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return st, E(404, "We couldn't find that team member.")
	}
	if err != nil {
		return st, err
	}
	if !st.InvitePending {
		return st, E(409, fmt.Sprintf("%s has already joined.", st.Name))
	}
	if err := s.canManage(ctx, actor, st); err != nil {
		return st, err
	}
	return st, nil
}

// canManage applies the rules for acting on someone else's account: same
// branch for branch-bound staff, owners only by owners, and never someone
// who can do more than you.
func (s *Service) canManage(ctx context.Context, actor Actor, st model.Staff) error {
	if !actor.IsOwner() && !actor.BranchID.IsZero() && st.BranchID != actor.BranchID {
		return E(403, "You can only manage team members at your branch.")
	}
	if st.Role == rbac.KeyOwner && !actor.IsOwner() {
		return E(403, "Only an owner can change an owner's account.")
	}
	theirs, err := s.PermissionsFor(ctx, st)
	if err != nil {
		return err
	}
	if ok, _ := actor.perms().Covers(theirs); !ok {
		return E(403, "This person has access you don't have, so you can't change their account.")
	}
	return nil
}

// ResendInvite sends a new invitation link; older links stop working.
func (s *Service) ResendInvite(ctx context.Context, actor Actor, id primitive.ObjectID) (StaffSaved, error) {
	if err := actor.Need(rbac.StaffCreate); err != nil {
		return StaffSaved{}, err
	}
	st, err := s.pendingMember(ctx, actor, id)
	if err != nil {
		return StaffSaved{}, err
	}
	recent, err := s.c("staff_invites").CountDocuments(ctx, bson.M{"staffId": st.ID, "createdAt": bson.M{"$gt": s.now().Add(-inviteCooldown)}})
	if err != nil {
		return StaffSaved{}, err
	}
	if recent > 0 {
		return StaffSaved{}, E(429, "We just sent an invitation. Wait a minute before sending another.")
	}
	by, _ := s.staffByID(ctx, actor.StaffID)
	link, err := s.issueInvite(ctx, st, by)
	if err != nil {
		return StaffSaved{}, err
	}
	s.audit(ctx, actor, "staff.invite_resent", "staff", st.ID.Hex(), st.Name, nil, bson.M{"email": st.Email})
	return StaffSaved{Staff: st, DevLink: s.devLink(link)}, nil
}

// CancelInvite withdraws an invitation that hasn't been accepted, removing
// the pending team member.
func (s *Service) CancelInvite(ctx context.Context, actor Actor, id primitive.ObjectID) error {
	if err := actor.Need(rbac.StaffUpdate); err != nil {
		return err
	}
	st, err := s.pendingMember(ctx, actor, id)
	if err != nil {
		return err
	}
	res, err := s.c("staff").DeleteOne(ctx, bson.M{"_id": st.ID, "restaurantId": actor.RestaurantID, "invitePending": true})
	if err != nil {
		return err
	}
	if res.DeletedCount == 0 {
		return E(409, fmt.Sprintf("%s accepted the invitation just now.", st.Name))
	}
	if _, err := s.c("staff_invites").UpdateMany(ctx,
		bson.M{"staffId": st.ID, "usedAt": bson.M{"$exists": false}},
		bson.M{"$set": bson.M{"usedAt": s.now()}}); err != nil {
		return err
	}
	s.audit(ctx, actor, "staff.invite_cancelled", "staff", st.ID.Hex(), st.Name, staffSnapshot(st), nil)
	return nil
}

// openInvite finds a live invitation and its team member, without using it.
func (s *Service) openInvite(ctx context.Context, token string) (Invite, model.Staff, error) {
	var inv Invite
	var st model.Staff
	token = strings.TrimSpace(token)
	if len(token) != 64 {
		return inv, st, errInviteGone
	}
	err := s.c("staff_invites").FindOne(ctx, bson.M{
		"tokenHash": resetHash(token), "usedAt": bson.M{"$exists": false}, "expiresAt": bson.M{"$gt": s.now()},
	}).Decode(&inv)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return inv, st, errInviteGone
	}
	if err != nil {
		return inv, st, err
	}
	err = s.c("staff").FindOne(ctx, bson.M{"_id": inv.StaffID, "invitePending": true, "active": true}).Decode(&st)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return inv, st, errInviteGone
	}
	return inv, st, err
}

// InviteDetails is what the invitation page shows: who's inviting whom, and to what.
func (s *Service) InviteDetails(ctx context.Context, token string) (InviteView, error) {
	inv, st, err := s.openInvite(ctx, token)
	if err != nil {
		return InviteView{}, err
	}
	rest, err := s.restaurant(ctx, st.RestaurantID)
	if err != nil {
		return InviteView{}, err
	}
	by, _ := s.staffByID(ctx, inv.InvitedBy)
	return InviteView{
		Restaurant: rest.Name, LogoURL: rest.LogoURL,
		BrandColor: rest.BrandColor, BrandAccent: rest.BrandAccent, BrandSurface: rest.BrandSurface,
		Name: st.Name, Email: st.Email,
		Role: s.roleName(ctx, st), InvitedBy: by.Name, ExpiresAt: inv.ExpiresAt,
	}, nil
}

// AcceptInvite spends an invitation: the person chooses their password,
// accepts the terms and is signed in. The link proves their email.
func (s *Service) AcceptInvite(ctx context.Context, token string, in AcceptInput) (LoginResult, error) {
	if !in.AcceptTerms {
		return LoginResult{}, E(400, "Accept the Terms of Service and Privacy Policy to join.")
	}
	_, st, err := s.openInvite(ctx, token)
	if err != nil {
		return LoginResult{}, err
	}
	// Check the password before using the link, so a weak one doesn't burn it.
	if err := strongPassword(in.Password, st.Email, st.Name); err != nil {
		return LoginResult{}, err
	}
	hash, err := auth.HashPassword(in.Password)
	if err != nil {
		return LoginResult{}, err
	}
	now := s.now()
	var inv Invite
	err = s.c("staff_invites").FindOneAndUpdate(ctx,
		bson.M{"tokenHash": resetHash(strings.TrimSpace(token)), "usedAt": bson.M{"$exists": false}, "expiresAt": bson.M{"$gt": now}},
		bson.M{"$set": bson.M{"usedAt": now}},
	).Decode(&inv)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return LoginResult{}, errInviteGone
	}
	if err != nil {
		return LoginResult{}, err
	}
	err = s.c("staff").FindOneAndUpdate(ctx,
		bson.M{"_id": inv.StaffID, "invitePending": true, "active": true},
		bson.M{
			"$set": bson.M{
				"passwordHash": hash, "passwordChangedAt": now, "invitePending": false, "joinedAt": now,
				"emailVerified": true, "emailVerifiedAt": now, "termsAcceptedAt": now, "termsVersion": TermsVersion,
				"newsletter": in.Newsletter, "failedLogins": 0,
			},
			"$unset": bson.M{"lockedUntil": ""},
			"$inc":   bson.M{"sessionVersion": 1},
		},
		returnAfter(),
	).Decode(&st)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return LoginResult{}, errInviteGone
	}
	if err != nil {
		return LoginResult{}, err
	}
	if in.Newsletter {
		now := now
		_, _ = s.c("staff").UpdateByID(ctx, st.ID, bson.M{"$set": bson.M{"newsletterAt": now}})
		s.syncNewsletter(ctx, st)
	}
	s.audit(ctx, Actor{RestaurantID: st.RestaurantID, StaffID: st.ID, Role: st.Role},
		"staff.joined", "staff", st.ID.Hex(), st.Name, nil, bson.M{"email": st.Email})
	return s.sessionFor(ctx, st)
}

// reinvite answers "forgot password" from someone who never accepted their
// invitation: a fresh invitation is the only way in.
func (s *Service) reinvite(ctx context.Context, st model.Staff) (string, error) {
	recent, err := s.c("staff_invites").CountDocuments(ctx, bson.M{"staffId": st.ID, "createdAt": bson.M{"$gt": s.now().Add(-inviteCooldown)}})
	if err != nil || recent > 0 {
		return "", err
	}
	by, _ := s.staffByID(ctx, st.InvitedBy)
	link, err := s.issueInvite(ctx, st, by)
	if err != nil {
		log.Printf("reinvite: %v", err)
		return "", nil
	}
	return link, nil
}

// SendPasswordReset emails a team member a reset link, so nobody needs to
// know or share anyone else's password.
func (s *Service) SendPasswordReset(ctx context.Context, actor Actor, id primitive.ObjectID) (ResetRequest, error) {
	if err := actor.Need(rbac.StaffUpdate); err != nil {
		return ResetRequest{}, err
	}
	var st model.Staff
	err := s.c("staff").FindOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID}).Decode(&st)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return ResetRequest{}, E(404, "We couldn't find that team member.")
	}
	if err != nil {
		return ResetRequest{}, err
	}
	if st.InvitePending {
		return ResetRequest{}, E(409, fmt.Sprintf("%s hasn't joined yet. Resend the invitation instead.", st.Name))
	}
	if !st.Active {
		return ResetRequest{}, E(409, fmt.Sprintf("%s is switched off. Switch them on first.", st.Name))
	}
	if err := s.canManage(ctx, actor, st); err != nil {
		return ResetRequest{}, err
	}
	out, err := s.RequestPasswordReset(ctx, st.Email)
	if err == nil {
		s.audit(ctx, actor, "staff.reset_sent", "staff", st.ID.Hex(), st.Name, nil, bson.M{"email": st.Email})
	}
	return out, err
}
