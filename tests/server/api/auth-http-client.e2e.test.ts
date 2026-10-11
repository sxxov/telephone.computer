import { expect, test } from "bun:test";
import { makeAuthHttpFixture } from "../../support/auth-http-fixture";

test("the shared TLS client preserves manual redirects, duplicate cookies and null response bodies", async () => {
  const fixture = await makeAuthHttpFixture((request) => {
    const path = new URL(request.url).pathname;
    if (path === "/redirect") {
      const headers = new Headers({ Location: "/destination" });
      headers.append("Set-Cookie", "first=one; Path=/");
      headers.append("Set-Cookie", "second=two; Path=/");
      return new Response("redirect", { status: 302, headers });
    }
    return new Response(null, { status: Number(path.slice(1)) });
  });
  try {
    const redirect = await fixture.client.request(fixture.url("/redirect"), {
      method: "GET",
      headers: {},
    });
    const redirectBody = await redirect.text();
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get("location")).toBe("/destination");
    expect(redirect.headers.getSetCookie()).toEqual([
      "first=one; Path=/",
      "second=two; Path=/",
    ]);
    expect(redirectBody).toBe("redirect");
    for (const [method, status] of [
      ["HEAD", 200],
      ["GET", 204],
      ["GET", 205],
      ["GET", 304],
    ] as const) {
      const response = await fixture.client.request(fixture.url(`/${status}`), {
        method,
        headers: {},
      });
      const body = await response.arrayBuffer();
      expect(response.status).toBe(status);
      expect(response.body).toBeNull();
      expect(body.byteLength).toBe(0);
    }
  } finally {
    await fixture.cleanup();
  }
});

test("closing the shared TLS client cancels all queued and active requests beyond eight sockets", async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let arrivals = 0;
  const fixture = await makeAuthHttpFixture(async () => {
    if (++arrivals === 8) entered.resolve();
    await release.promise;
    return new Response(null, { status: 204 });
  });
  const requests = Array.from({ length: 12 }, () =>
    fixture.client.request(fixture.url("/held"), {
      method: "GET",
      headers: {},
    }),
  );
  const settled = Promise.allSettled(requests);
  try {
    await entered.promise;
    expect(arrivals).toBe(8);
    fixture.client.close();
    const results = await settled;
    expect(results).toHaveLength(12);
    expect(results.every((result) => result.status === "rejected")).toBe(true);
  } finally {
    release.resolve();
    await fixture.cleanup();
    await settled;
  }
});
