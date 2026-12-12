// Package domain holds the rules and data of {{name}}. It imports the standard library only, and no I/O.
package domain

// Health says whether the service can do its work.
type Health struct {
	Service string `json:"service"`
	OK      bool   `json:"ok"`
}

// NewHealth is the health of a service that runs.
func NewHealth(service string) Health {
	return Health{Service: service, OK: true}
}
