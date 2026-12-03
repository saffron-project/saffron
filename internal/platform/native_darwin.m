//go:build darwin && cgo
#import <AppKit/AppKit.h>
#import <Foundation/Foundation.h>
static void onmain(void (^block)(void)) {if ([NSThread isMainThread]) block(); else dispatch_sync(dispatch_get_main_queue(),block);}
int saffron_trash(const char *path) {@autoreleasepool {NSError *error=nil;return [[NSFileManager defaultManager] trashItemAtURL:[NSURL fileURLWithPath:[NSString stringWithUTF8String:path]] resultingItemURL:nil error:&error];}}
int saffron_reveal(const char *path) {@autoreleasepool {NSString *p=[NSString stringWithUTF8String:path];if(![[NSFileManager defaultManager] fileExistsAtPath:p]) return 0;onmain(^{[[NSWorkspace sharedWorkspace] activateFileViewerSelectingURLs:@[[NSURL fileURLWithPath:p]]];});return 1;}}
int saffron_clipboard(const char *text,const char *html) {__block int ok=0;@autoreleasepool {NSString *t=[NSString stringWithUTF8String:text],*h=[NSString stringWithUTF8String:html];onmain(^{NSPasteboard *p=[NSPasteboard generalPasteboard];[p clearContents];NSPasteboardItem *i=[[NSPasteboardItem alloc]init];[i setString:t forType:NSPasteboardTypeString];if(h.length)[i setString:h forType:NSPasteboardTypeHTML];ok=[p writeObjects:@[i]];[i release];});}return ok;}
int saffron_open(const char *url) {__block int ok=0;@autoreleasepool {NSURL *u=[NSURL URLWithString:[NSString stringWithUTF8String:url]];onmain(^{ok=[[NSWorkspace sharedWorkspace] openURL:u];});}return ok;}
