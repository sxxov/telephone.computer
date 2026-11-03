package api

// Close ends c's core, so a test in a synctest bubble leaves nothing running when it ends.
func Close(c *Core) error { return c.core.Close() }
