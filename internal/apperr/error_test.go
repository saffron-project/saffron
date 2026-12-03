package apperr

import (
	"encoding/json"
	"errors"
	"fmt"
	"testing"
)

func TestErrorRoundTrip(t *testing.T) {
	e := Wrap(IO, "failed", errors.New("disk full"))
	var v Error
	if err := json.Unmarshal([]byte(e.Error()), &v); err != nil || v.Detail != "disk full" || v.Code != IO {
		t.Fatal(v, err)
	}
	if CodeOf(fmt.Errorf("wrapped: %w", e)) != IO || CodeOf(errors.New("ordinary")) != Internal {
		t.Fatal("wrong code")
	}
}
