#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>

static BOOL done = NO;
static NSString *finalOutput = nil;
static NSString *targetURL = nil;

@interface Runner : NSObject <WKNavigationDelegate>
@property(nonatomic, strong) WKWebView *webView;
@property(nonatomic, strong) NSDate *deadline;
- (void)start;
- (void)poll;
@end

@implementation Runner
- (instancetype)init {
    self = [super init];
    if (self) {
        WKWebViewConfiguration *config = [[WKWebViewConfiguration alloc] init];
        _webView = [[WKWebView alloc] initWithFrame:NSMakeRect(0, 0, 1200, 900) configuration:config];
        _webView.navigationDelegate = self;
        _deadline = [NSDate dateWithTimeIntervalSinceNow:30];
    }
    return self;
}

- (void)start {
    NSURL *url = [NSURL URLWithString:targetURL];
    [self.webView loadRequest:[NSURLRequest requestWithURL:url]];
}

- (void)finishWithJSON:(NSString *)json {
    finalOutput = [json copy];
    done = YES;
}

- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
    [self poll];
}

- (void)webView:(WKWebView *)webView didFailNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    [self finishWithJSON:[NSString stringWithFormat:@"{\"finished\":false,\"fatal\":\"navigation failed: %@\"}", error.localizedDescription]];
}

- (void)webView:(WKWebView *)webView didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    [self finishWithJSON:[NSString stringWithFormat:@"{\"finished\":false,\"fatal\":\"provisional navigation failed: %@\"}", error.localizedDescription]];
}

- (void)poll {
    if ([[NSDate date] compare:self.deadline] == NSOrderedDescending) {
        [self finishWithJSON:@"{\"finished\":false,\"fatal\":\"timeout waiting for spike results\"}"];
        return;
    }
    [self.webView evaluateJavaScript:@"document.title" completionHandler:^(id value, NSError *error) {
        if ([value isKindOfClass:[NSString class]] && [value isEqualToString:@"spike-results-ready"]) {
            [self.webView evaluateJavaScript:@"document.getElementById('results')?.textContent || ''" completionHandler:^(id result, NSError *evalError) {
                if ([result isKindOfClass:[NSString class]] && [(NSString *)result length] > 0) {
                    [self finishWithJSON:(NSString *)result];
                } else {
                    NSString *description = evalError.localizedDescription ?: @"empty";
                    [self finishWithJSON:[NSString stringWithFormat:@"{\"finished\":false,\"fatal\":\"missing results element: %@\"}", description]];
                }
            }];
        } else {
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.15 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
                [self poll];
            });
        }
    }];
}
@end

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        targetURL = argc > 1 ? [NSString stringWithUTF8String:argv[1]] : @"http://127.0.0.1:8765/index.html";
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
        Runner *runner = [[Runner alloc] init];
        NSWindow *window = [[NSWindow alloc] initWithContentRect:NSMakeRect(-2000, -2000, 1200, 900)
                                                       styleMask:NSWindowStyleMaskTitled
                                                         backing:NSBackingStoreBuffered
                                                           defer:NO];
        window.contentView = runner.webView;
        [window orderOut:nil];
        [runner start];
        while (!done) {
            @autoreleasepool {
                [[NSRunLoop mainRunLoop] runMode:NSDefaultRunLoopMode beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.05]];
            }
        }
        if (finalOutput) printf("%s\n", finalOutput.UTF8String);
        else printf("{\"finished\":false,\"fatal\":\"runner exited without output\"}\n");
    }
    return 0;
}
