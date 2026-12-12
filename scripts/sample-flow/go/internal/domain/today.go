package domain

import (
	"time"

	"example.com/orders/internal/adapters/clock"
)

// Today is the date now: the domain reaching into an adapter.
func Today() time.Time { return clock.Now() }
