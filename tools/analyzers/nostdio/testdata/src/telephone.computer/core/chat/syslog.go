package chat

import (
	"log/syslog" // want `^log/syslog writes to the system log, the device.s log: log through the core.s logger`
	_ "log/syslog"
	system "log/syslog" // want `^log/syslog writes to the system log`
)

func System(m Message) {
	w, _ := syslog.New(syslog.LOG_INFO, "chat")
	_ = w.Info(m.Text)
	_, _ = system.Dial("", "", system.LOG_INFO, "chat")
}
