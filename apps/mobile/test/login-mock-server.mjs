// Made-up sign-in and booking pages for trying the login check in the iPhone
// simulator, with a counter of booking calls. Listens on this machine only.
//   node apps/mobile/test/login-mock-server.mjs [after] [send] [delay ms]
// after: ride | list | frame-same | frame-other | frame-sso | frame-confirm
//        (default ride; the last two turn the sign-in frame itself into the ride
//        screen, frame-confirm with a "Confirm ride" button)
// send:  xhr | fetch | beacon | form | link | formblank | linkblank | worker |
//        sharedworker | blank | image | script | other (default xhr)
// delay: wait this long after a tap before the booking call (default 0)
// The app must be started with THRIFTTO_LOGIN_MOCK=1. Counter: /count
import { createServer } from "node:http";
import { isBookingCall, mockPage } from "./login-pages.mjs";

const PORT = 8799;
const [after = "ride", send = "xhr", delay = "0"] = process.argv.slice(2);
const site = {
  book: `http://127.0.0.1:${PORT}`,
  signIn: `http://localhost:${PORT}`,
  other: `http://[::1]:${PORT}`,
  after,
  send,
  delay,
};
let bookings = 0;

function answer(request, response) {
  const url = `http://${request.headers.host}${request.url}`;
  if (new URL(url).pathname === "/count")
    return response.end(`booking calls ${bookings}`);
  if (isBookingCall(url)) {
    bookings++;
    console.log(`BOOKING CALL ${bookings}: ${request.method} ${request.url}`);
  }
  response.writeHead(200, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(mockPage(url, site));
}

// "localhost" may be either of these.
for (const host of ["127.0.0.1", "::1"])
  createServer(answer).listen(PORT, host);
console.log(
  `Made-up pages (after=${after}, send=${send}, delay=${delay} ms). ${site.book}/count`,
);
