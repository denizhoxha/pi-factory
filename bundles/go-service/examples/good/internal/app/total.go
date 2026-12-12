package app

import "example/internal/domain"

// Store is what the app needs from storage.
type Store interface{ Items() []domain.Item }

// Total adds the prices.
func Total(s Store) int {
	n := 0
	for _, it := range s.Items() {
		n += it.Price
	}
	return n
}
