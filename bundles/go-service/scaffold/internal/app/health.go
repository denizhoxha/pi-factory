// Package app holds the use cases of {{name}}. What a use case needs from outside is an interface defined here.
package app

import "{{module}}/internal/domain"

// Service is what the adapters call.
type Service struct {
	name string
}

// NewService makes the use cases of the service called name.
func NewService(name string) *Service {
	return &Service{name: name}
}

// Health reports the health of the service.
func (s *Service) Health() domain.Health {
	return domain.NewHealth(s.name)
}
