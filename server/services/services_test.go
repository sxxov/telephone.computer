package services_test

import (
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"

	"telephone.computer/server/api/apitest"
	"telephone.computer/server/config"
	"telephone.computer/server/identity/idtoken"
	"telephone.computer/server/logging"
	"telephone.computer/server/replica/replicatest"
	"telephone.computer/server/services"
	"telephone.computer/server/store"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/sqlitetest"
)

// control is control.db as the server opens it.
var control = sqlitetest.New(store.OpenControl)

// procedures returns every method of every service in the API's protobuf package, as the path Connect serves it at.
func procedures() []string {
	var out []string
	api := apiv1.File_api_v1_auth_proto.Package()
	protoregistry.GlobalFiles.RangeFilesByPackage(api, func(f protoreflect.FileDescriptor) bool {
		for i := range f.Services().Len() {
			svc := f.Services().Get(i)
			for j := range svc.Methods().Len() {
				out = append(out, "/"+string(svc.FullName())+"/"+string(svc.Methods().Get(j).Name()))
			}
		}
		return true
	})
	return out
}

// Every method of every api.v1 service is served: a call without a session reaches its service, which refuses it or
// finds it invalid, and none finds no route.
func TestEveryServiceOfTheAPIIsMounted(t *testing.T) {
	t.Parallel()
	logger := logging.New(io.Discard)
	mux := services.Mux(control.Open(t), idtoken.New(config.Identity{}, time.Time{}, nil, logger),
		(&replicatest.Landing{}).Landed, config.Config{PublicURL: "https://server.test"}, logger)
	ts := apitest.Serve(mux, logger)
	t.Cleanup(ts.Close)
	all := procedures()
	if len(all) == 0 {
		t.Fatal("api.v1 has no service, so the test checks nothing")
	}
	for _, procedure := range all {
		t.Run(procedure, func(t *testing.T) {
			t.Parallel()
			res, err := ts.Client().Post(ts.URL+procedure, "application/json", strings.NewReader("{}"))
			if err != nil {
				t.Fatal(err)
			}
			if err := res.Body.Close(); err != nil {
				t.Error(err)
			}
			if res.StatusCode == http.StatusNotFound {
				t.Errorf("%s answers %s: mount its service in services.Mux", procedure, res.Status)
			}
		})
	}
}
