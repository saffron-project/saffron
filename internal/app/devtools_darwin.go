//go:build darwin && cgo && private_mac_apis && (!production || devtools)

package app

/*
#cgo CFLAGS: -x objective-c
#cgo LDFLAGS: -framework Cocoa -framework WebKit

#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#import <objc/message.h>

static void saffronShowAndDetachInspector(WKWebView *webView) {
	SEL inspectorSelector = NSSelectorFromString(@"_inspector");
	if (![webView respondsToSelector:inspectorSelector]) {
		return;
	}
	id inspector = nil;
	@try {
		inspector = ((id (*)(id, SEL))objc_msgSend)(webView, inspectorSelector);
	} @catch (NSException *exception) {
		return;
	}
	if (inspector == nil) {
		return;
	}

	SEL showSelector = NSSelectorFromString(@"show");
	if (![inspector respondsToSelector:showSelector]) {
		return;
	}
	@try {
		((void (*)(id, SEL))objc_msgSend)(inspector, showSelector);
	} @catch (NSException *exception) {
		return;
	}

	inspector = [inspector retain];
	dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 500 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
		SEL detachSelector = NSSelectorFromString(@"detach");
		@try {
			if ([inspector respondsToSelector:detachSelector]) {
				((void (*)(id, SEL))objc_msgSend)(inspector, detachSelector);
			}
		} @catch (NSException *exception) {
		}
		[inspector release];
	});
}

void saffronOpenDevtools(void *window) {
	if (window == nil) {
		return;
	}
	NSWindow *nsWindow = [(NSWindow *)window retain];
	dispatch_async(dispatch_get_main_queue(), ^{
		WKWebView *webView = nil;
		@try {
			webView = [nsWindow valueForKey:@"webView"];
		} @catch (NSException *exception) {
			[nsWindow release];
			return;
		}
		if (![webView isKindOfClass:[WKWebView class]]) {
			[nsWindow release];
			return;
		}

		id preferences = webView.configuration.preferences;
		SEL setDeveloperExtras = NSSelectorFromString(@"_setDeveloperExtrasEnabled:");
		BOOL developerExtrasSet = NO;
		if ([preferences respondsToSelector:setDeveloperExtras]) {
			@try {
				((void (*)(id, SEL, BOOL))objc_msgSend)(preferences, setDeveloperExtras, YES);
				developerExtrasSet = YES;
			} @catch (NSException *exception) {
			}
		}
		if (!developerExtrasSet) {
			@try {
				[preferences setValue:@YES forKey:@"developerExtrasEnabled"];
			} @catch (NSException *exception) {
				[nsWindow release];
				return;
			}
		}

		saffronShowAndDetachInspector(webView);
		[nsWindow release];
	});
}
*/
import "C"

import "github.com/wailsapp/wails/v3/pkg/application"

func openDevtools(window *application.WebviewWindow) {
	C.saffronOpenDevtools(window.NativeWindow())
}
