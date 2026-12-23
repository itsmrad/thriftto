// Test-only: made-up pages with a frame from another host, for the bar at checkout.
// Every name under .localhost is this machine, so each page and frame has a host of its own.
import { createServer } from "node:http";

const at = (name, path) => `http://${name}.localhost:9090${path}`;
const html = (title, body) =>
  `<!doctype html><meta name=viewport content="width=device-width"><title>${title}</title><h1>${title}</h1>${body}`;
const pages = {
  // The frame loads, goes to a third host by itself, changes its address without a load, and loads again.
  "/shop": html(
    "Made-up shop",
    `<iframe src="${at("frame", "/frame")}" width=300 height=120></iframe>
     <form method=post action="${at("other", "/end")}"><button aria-label="Send form">Send form</button></form>
     <form method=post action="${at("sign-in.a-long-name-for-a-shop.pay-here", "/end")}"><button aria-label="Send long form">Send long form</button></form>`,
  ),
  "/frame": html(
    "Frame one",
    `<script>setTimeout(()=>{history.pushState(0,"","/pushed")},1500);setTimeout(()=>{location="${at("third", "/frame-two")}"},3000)</script>`,
  ),
  "/frame-two": html(
    "Frame two",
    `<script>setTimeout(()=>{location.hash="moved"},1000);setTimeout(()=>{if(!location.search)location.search="again"},2000)</script>`,
  ),
  "/end": html("Another page", "<p>Made up.</p>"),
};
createServer((req, res) => {
  const page = pages[new URL(req.url, "http://x").pathname];
  console.log(req.method, req.headers.host, req.url);
  res
    .writeHead(page ? 200 : 404, { "Content-Type": "text/html" })
    .end(page ?? "");
}).listen(9090, "127.0.0.1");
