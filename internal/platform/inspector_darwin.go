//go:build darwin && cgo && !purego && !ios && !server && private_mac_apis && (!production || devtools)

package platform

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
	dispatch_after(dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_SEC), dispatch_get_main_queue(), ^{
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
				NSLog(@"[Saffron] Could not enable Web Inspector developer extras: %@", exception.reason);
			}
		}
		if (!developerExtrasSet) {
			@try {
				[preferences setValue:@YES forKey:@"developerExtrasEnabled"];
			} @catch (NSException *exception) {
				NSLog(@"[Saffron] Could not enable Web Inspector developer extras: %@", exception.reason);
			}
		}

		saffronShowAndDetachInspector(webView);
		[nsWindow release];
	});
}
*/
import "C"

import "unsafe"

func (s *Service) OpenWebInspector(window unsafe.Pointer) {
	C.saffronOpenDevtools(window)
}
