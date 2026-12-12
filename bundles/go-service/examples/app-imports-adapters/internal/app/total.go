package app

import "example/internal/adapters/db"

// Total asks the database adapter directly, instead of an interface the adapter implements.
func Total() int { return db.Count() }
