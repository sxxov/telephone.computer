package phone

// Own may read WhatsApp's address formats: the fake of WhatsApp's servers routes by them, as the servers do.
func Own(server string) bool { return server == "s.whatsapp.net" }
