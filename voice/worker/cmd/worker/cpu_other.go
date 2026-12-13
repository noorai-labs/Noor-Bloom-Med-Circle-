//go:build !unix

package main

// cpuPercent is not reported on non-Unix development machines.
func cpuPercent() *int { return nil }
