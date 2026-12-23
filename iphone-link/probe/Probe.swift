// Test-only: asks from inside the simulator whether an address answers, the two ways the app
// can ask: a web page (WKWebView) and the app's own request (URLSession). One try each.
// TARGETS="page=https://example.com/ app=https://example.com/"
import UIKit
import WebKit

@main
final class Probe: UIResponder, UIApplicationDelegate, WKNavigationDelegate {
  var window: UIWindow?
  let web = WKWebView(frame: UIScreen.main.bounds)
  var done: ((String) -> Void)?

  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    let window = UIWindow(frame: UIScreen.main.bounds)
    window.rootViewController = UIViewController()
    window.rootViewController?.view.addSubview(web)
    window.makeKeyAndVisible()
    self.window = window
    web.navigationDelegate = self
    let targets = ProcessInfo.processInfo.environment["TARGETS"] ?? ""
    next(targets.split(separator: " ").map(String.init)[...])
    return true
  }

  func next(_ targets: ArraySlice<String>) {
    guard let target = targets.first, let cut = target.firstIndex(of: "="),
      let url = URL(string: String(target[target.index(after: cut)...]))
    else {
      print("PROBE end")
      fflush(stdout)
      exit(0)
    }
    let kind = String(target[..<cut])
    var open = true
    let finish: (String) -> Void = { result in
      DispatchQueue.main.async {
        guard open else { return }
        open = false
        self.done = nil
        self.web.stopLoading()
        print("PROBE \(kind) \(url.absoluteString) \(result)")
        fflush(stdout)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { self.next(targets.dropFirst()) }
      }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 10) { finish("UNCLEAR timeout") }
    let request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData)
    if kind == "page" {
      done = finish
      web.load(request)
    } else {
      URLSession(configuration: .ephemeral).dataTask(with: request) { _, response, error in
        finish(response != nil ? "REACHED" : Probe.failed(error))
      }.resume()
    }
  }

  static func failed(_ error: Error?) -> String {
    "failed \((error as NSError?)?.code ?? 0)"
  }

  // The first answer is enough: nothing of the page is loaded or run.
  func webView(
    _ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
    decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
  ) {
    decisionHandler(.cancel)
    done?("REACHED")
  }
  func webView(
    _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
    withError error: Error
  ) {
    done?(Probe.failed(error))
  }
}
