// Package testsamples holds no code and is no harness package: its tests are the add-test recipe's Go samples, an L1
// and an L4 test that use the harness's pieces together, each case in parallel. The pieces are synctest's fake clock
// (testing/synctest), the strict HTTP stub and the cassettes (httpstub), template database files (sqlitetest), and the
// captured log with the content sentinel (logtest). The samples' subjects are stand-ins, written in the tests, until
// product code of each kind exists to test instead.
package testsamples
