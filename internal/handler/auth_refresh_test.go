package handler

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"my-pet/internal/middleware"
	"my-pet/internal/model"
)

type tokenPair struct {
	Token        string `json:"token"`
	RefreshToken string `json:"refresh_token"`
	User         struct {
		ID       string `json:"id"`
		Username string `json:"username"`
	} `json:"user"`
}

func loginPair(t *testing.T, r *gin.Engine, username, password string) tokenPair {
	t.Helper()
	code, body := doReq(t, r, "POST", "/api/auth/login",
		`{"username":"`+username+`","password":"`+password+`"}`, "")
	if code != 200 {
		t.Fatalf("login failed: %d %s", code, body)
	}
	var p tokenPair
	if err := json.Unmarshal([]byte(body), &p); err != nil {
		t.Fatal(err)
	}
	if p.Token == "" || p.RefreshToken == "" {
		t.Fatalf("login should return token and refresh_token: %s", body)
	}
	return p
}

func refreshPair(t *testing.T, r *gin.Engine, refreshToken string) (int, string, tokenPair) {
	t.Helper()
	code, body := doReq(t, r, "POST", "/api/auth/refresh",
		`{"refresh_token":"`+refreshToken+`"}`, "")
	var p tokenPair
	if code == 200 {
		if err := json.Unmarshal([]byte(body), &p); err != nil {
			t.Fatal(err)
		}
	}
	return code, body, p
}

func seedUser(t *testing.T, h *Handler, id, username, password string) {
	t.Helper()
	u := &model.User{ID: id, Username: username, Role: "member"}
	if err := hashPassword(u, password); err != nil {
		t.Fatal(err)
	}
	if err := h.DB.Create(u).Error; err != nil {
		t.Fatal(err)
	}
}

func TestRefreshTokenRotationAndLogout(t *testing.T) {
	h, r := setupTest(t)
	seedUser(t, h, newID(), "refresher", "pass1234")

	pair := loginPair(t, r, "refresher", "pass1234")
	if pair.User.Username != "refresher" {
		t.Fatalf("login should return user info, got %+v", pair.User)
	}

	// 数据库只存哈希，不存明文
	var stored model.RefreshToken
	if err := h.DB.First(&stored).Error; err != nil {
		t.Fatal(err)
	}
	if stored.TokenHash == pair.RefreshToken || stored.TokenHash != middleware.HashToken(pair.RefreshToken) {
		t.Fatalf("refresh token should be stored as sha256 hash")
	}

	// 刷新成功并轮换
	code, body, next := refreshPair(t, r, pair.RefreshToken)
	if code != 200 || next.Token == "" || next.RefreshToken == "" {
		t.Fatalf("refresh failed: %d %s", code, body)
	}
	if next.RefreshToken == pair.RefreshToken {
		t.Fatalf("refresh token should rotate")
	}

	// 新访问令牌可用
	if code, _ := doReq(t, r, "GET", "/api/auth/me", "", next.Token); code != 200 {
		t.Fatalf("refreshed token should work, got %d", code)
	}

	// 旧刷新令牌一次性，重放被拒
	code, body, _ = refreshPair(t, r, pair.RefreshToken)
	if code != 401 || !strings.Contains(body, "登录已过期") {
		t.Fatalf("old refresh token should be rejected: %d %s", code, body)
	}

	// 注销后当前刷新令牌失效
	if code, _ := doReq(t, r, "POST", "/api/auth/logout",
		`{"refresh_token":"`+next.RefreshToken+`"}`, ""); code != 200 {
		t.Fatalf("logout should succeed")
	}
	code, _, _ = refreshPair(t, r, next.RefreshToken)
	if code != 401 {
		t.Fatalf("refresh token should be revoked after logout, got %d", code)
	}
}

func TestRefreshTokenExpiredRejected(t *testing.T) {
	h, r := setupTest(t)
	uid := newID()
	seedUser(t, h, uid, "expired-user", "pass1234")
	raw, hash, err := middleware.GenerateRefreshToken()
	if err != nil {
		t.Fatal(err)
	}
	h.DB.Create(&model.RefreshToken{
		UserID:    uid,
		TokenHash: hash,
		ExpiresAt: time.Now().Add(-time.Hour),
	})
	code, body, _ := refreshPair(t, r, raw)
	if code != 401 || !strings.Contains(body, "登录已过期") {
		t.Fatalf("expired refresh token should be rejected: %d %s", code, body)
	}
	var count int64
	h.DB.Model(&model.RefreshToken{}).Count(&count)
	if count != 0 {
		t.Fatalf("expired refresh token should be cleaned, left %d", count)
	}
}

func TestChangePasswordRevokesOtherSessions(t *testing.T) {
	h, r := setupTest(t)
	uid := newID()
	seedUser(t, h, uid, "pwd-user", "pass1234")

	first := loginPair(t, r, "pwd-user", "pass1234")
	second := loginPair(t, r, "pwd-user", "pass1234")

	// 携带第一台设备的刷新令牌改密：保留当前设备，踢掉其它设备
	code, body := doReq(t, r, "PUT", "/api/auth/password",
		`{"old_password":"pass1234","new_password":"newpass99","refresh_token":"`+first.RefreshToken+`"}`,
		first.Token)
	if code != 200 {
		t.Fatalf("change password failed: %d %s", code, body)
	}
	if code, _, _ := refreshPair(t, r, first.RefreshToken); code != 200 {
		t.Fatalf("current device refresh token should stay valid, got %d", code)
	}
	if code, _, _ := refreshPair(t, r, second.RefreshToken); code != 401 {
		t.Fatalf("other device refresh token should be revoked, got %d", code)
	}
}
