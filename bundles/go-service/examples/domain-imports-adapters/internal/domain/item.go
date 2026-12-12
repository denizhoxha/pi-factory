package domain

import "example/internal/adapters/db"

// Known says how many items the storage has: the domain reaching into an adapter.
func Known() int { return db.Count() }
