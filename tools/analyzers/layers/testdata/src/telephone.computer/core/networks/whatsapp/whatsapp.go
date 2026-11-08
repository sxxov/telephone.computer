package whatsapp

import "telephone.computer/core/replay" // want `telephone.computer/core/replay records: outside it, only a file that needs the recorder build tag may import it`

var Recorder = replay.Name
