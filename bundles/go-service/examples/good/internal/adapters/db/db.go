package db

import "example/internal/domain"

// Memory keeps items in memory.
type Memory struct{}

// Items lists what is stored.
func (Memory) Items() []domain.Item { return []domain.Item{{Price: 2}} }
