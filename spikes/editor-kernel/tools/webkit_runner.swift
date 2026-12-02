import Cocoa
import WebKit

let urlString = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "http://127.0.0.1:8765/index.html"
let timeoutSeconds: TimeInterval = 30
var done = false
var output: String?

final class Runner: NSObject, WKNavigationDelegate {
    let webView: WKWebView
    let deadline = Date().addingTimeInterval(timeoutSeconds)

    override init() {
        let config = WKWebViewConfiguration()
        webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 1200, height: 900), configuration: config)
        super.init()
        webView.navigationDelegate = self
    }

    func start() {
        webView.load(URLRequest(url: URL(string: urlString)!))
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        poll()
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        output = "{\"finished\":false,\"fatal\":\"navigation failed: \(error.localizedDescription)\"}"
        done = true
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        output = "{\"finished\":false,\"fatal\":\"provisional navigation failed: \(error.localizedDescription)\"}"
        done = true
    }

    func poll() {
        if Date() > deadline {
            output = "{\"finished\":false,\"fatal\":\"timeout waiting for spike results\"}"
            done = true
            return
        }
        webView.evaluateJavaScript("document.title") { [weak self] value, error in
            guard let self = self else { return }
            if let title = value as? String, title == "spike-results-ready" {
                self.webView.evaluateJavaScript("document.getElementById('results')?.textContent || ''") { result, evalError in
                    if let text = result as? String, !text.isEmpty {
                        output = text
                    } else {
                        let description = evalError?.localizedDescription ?? "empty"
                        output = "{\"finished\":false,\"fatal\":\"missing results element: \(description)\"}"
                    }
                    done = true
                }
            } else {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { self.poll() }
            }
        }
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let runner = Runner()
let window = NSWindow(contentRect: NSRect(x: -2000, y: -2000, width: 1200, height: 900), styleMask: [.titled], backing: .buffered, defer: false)
window.contentView = runner.webView
window.orderOut(nil)
runner.start()

while !done {
    RunLoop.main.run(mode: .default, before: Date(timeIntervalSinceNow: 0.05))
}
if let output {
    print(output)
} else {
    print("{\"finished\":false,\"fatal\":\"runner exited without output\"}")
}
