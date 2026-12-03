package apperr

import (
	"encoding/json"
	"errors"
)

type Code string

const (
	Invalid        Code = "invalid"
	NotFound       Code = "not_found"
	AlreadyExists  Code = "already_exists"
	OutsideLibrary Code = "outside_library"
	Conflict       Code = "conflict"
	IO             Code = "io"
	Network        Code = "network"
	Timeout        Code = "timeout"
	Unsupported    Code = "unsupported"
	Locked         Code = "locked"
	Internal       Code = "internal"
)

type Error struct {
	Code    Code           `json:"code"`
	Message string         `json:"message"`
	Detail  string         `json:"detail,omitempty"`
	Params  map[string]any `json:"params,omitempty"`
}

func (e *Error) Error() string    { b, _ := json.Marshal(e); return string(b) }
func New(c Code, m string) *Error { return &Error{Code: c, Message: m} }
func Wrap(c Code, m string, err error) *Error {
	e := New(c, m)
	if err != nil {
		e.Detail = err.Error()
	}
	return e
}
func CodeOf(err error) Code {
	var e *Error
	if errors.As(err, &e) {
		return e.Code
	}
	return Internal
}
func Limit(mb int) *Error {
	e := New(Invalid, "size limit exceeded")
	e.Params = map[string]any{"limitMB": mb}
	return e
}
func File(err error) error {
	if err == nil {
		return nil
	}
	c := IO
	if errors.Is(err, errors.ErrUnsupported) {
		c = Unsupported
	}
	return Wrap(c, "file operation failed", err)
}
