package main

import (
	"example/internal/adapters/db"
	"example/internal/app"
)

func main() { println(app.Total(db.Memory{})) }
