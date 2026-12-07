#import <Cocoa/Cocoa.h>
#import <unistd.h>
#import <arpa/inet.h>

static NSString *hostErrorDetail(NSString *message) {
    // The bundled server uses Chinese for its line protocol in both interfaces.
    NSString *prefix = @"端口 ", *suffix = @" 已被其他服务占用。";
    if (message.length > prefix.length + suffix.length &&
        [message hasPrefix:prefix] && [message hasSuffix:suffix]) {
        NSRange range = NSMakeRange(prefix.length, message.length - prefix.length - suffix.length);
        return [NSString stringWithFormat:NSLocalizedString(@"error.portOccupied", nil), [message substringWithRange:range]];
    }
    if ([message isEqual:@"启动端口需要是 1 到 65535 之间的整数"])
        return NSLocalizedString(@"error.invalidPort", nil);
    if ([message hasPrefix:@"双人对战 "] || [message hasPrefix:@"双人合作 "] ||
        [message hasPrefix:@"Latchlight — local game / 本机游戏 "] || [message isEqual:@"已有房间正在运行。"]) return @"";
    return message;
}

// The room publishes its usable IPv4 interfaces in priority order. Only the
// host changes when converting one of its game links to the partner lobby.
static NSArray<NSString *> *partnerLobbies(NSData *data, NSURL *local) {
    id json = data.length ? [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL] : nil;
    id list = [json isKindOfClass:NSDictionary.class] ? json[@"urls"] : nil;
    if (![list isKindOfClass:NSArray.class]) return nil;
    NSMutableOrderedSet<NSString *> *links = [NSMutableOrderedSet orderedSet];
    for (id value in list) {
        if (![value isKindOfClass:NSString.class]) continue;
        NSURLComponents *address = [NSURLComponents componentsWithString:value];
        if (![address.scheme isEqual:@"http"] || ![address.path isEqual:@"/"] ||
            address.user || address.password || address.fragment ||
            ![(address.port ?: @80) isEqual:(local.port ?: @80)]) continue;
        struct in_addr ipv4;
        if (!address.host.length || inet_pton(AF_INET, address.host.UTF8String, &ipv4) != 1) continue;
        uint32_t ip = ntohl(ipv4.s_addr);
        if ((ip >> 24) != 10 && (ip >> 20) != 0xac1 && (ip >> 16) != 0xc0a8 && (ip >> 16) != 0xa9fe) continue;
        address.query = @"menu=1";
        [links addObject:address.URL.absoluteString];
    }
    return links.array;
}

@interface RoomHost : NSObject <NSApplicationDelegate, NSURLSessionTaskDelegate>
@property(strong) NSWindow *window;
@property(strong) NSTextField *status;
@property(strong) NSButton *openButton;
@property(strong) NSPopUpButton *invitePicker;
@property(strong) NSButton *inviteButton;
@property(strong) NSTextField *inviteHint;
@property(strong) NSArray<NSString *> *inviteLinks;
@property(strong) NSTimer *inviteTimer;
@property(strong) NSURLSession *inviteSession;
@property(strong) NSURLSessionDataTask *inviteRequest;
@property NSUInteger inviteSerial;
@property BOOL copying;
@property(strong) NSURL *roomURL;
@property(strong) NSTask *host;
@property BOOL reusedRoom;
@property BOOL browserOpened;
@property BOOL openLobbyOnLaunch;
@end

@implementation RoomHost
- (void)openGame:(id)sender {
    self.browserOpened = self.roomURL && [[NSWorkspace sharedWorkspace] openURL:self.roomURL];
    if (!self.browserOpened)
        self.status.stringValue = [NSString stringWithFormat:NSLocalizedString(@"room.openManually", nil), self.roomURL.absoluteString];
}

- (BOOL)writeInvite:(NSString *)invite {
    NSPasteboard *board = NSPasteboard.generalPasteboard;
    [board clearContents];
    return [board setString:invite forType:NSPasteboardTypeString];
}

- (void)inviteSelectionChanged:(id)sender {
    NSString *key = self.inviteLinks.count > 1 ? @"invite.choose" : @"invite.share";
    self.inviteHint.stringValue = NSLocalizedString(key, nil);
}

- (void)showInvites:(NSArray<NSString *> *)links {
    NSString *selection = self.invitePicker.titleOfSelectedItem;
    if (![self.inviteLinks isEqual:links]) {
        [self.invitePicker removeAllItems];
        [self.invitePicker addItemsWithTitles:links ?: @[]];
        if (selection && [links containsObject:selection]) [self.invitePicker selectItemWithTitle:selection];
        self.inviteLinks = links;
        if (links.count) [self inviteSelectionChanged:nil];
    }
    if (!links.count) {
        self.inviteHint.stringValue = NSLocalizedString(links ? @"invite.offline" : @"invite.unavailable", nil);
    }
    self.inviteButton.enabled = links.count > 0 && !self.copying;
    self.invitePicker.enabled = links.count > 0 && !self.copying;
}

- (void)refreshInvitesForCopy:(NSString *)wanted {
    if (!self.roomURL || (self.inviteRequest && !wanted)) return;
    [self.inviteRequest cancel];
    NSUInteger serial = ++self.inviteSerial;
    self.copying = wanted != nil;
    if (wanted) {
        self.inviteButton.enabled = self.invitePicker.enabled = NO;
        self.inviteHint.stringValue = NSLocalizedString(@"invite.checking", nil);
    }
    NSURL *url = [NSURL URLWithString:@"/room-info" relativeToURL:self.roomURL].absoluteURL;
    NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url cachePolicy:NSURLRequestReloadIgnoringLocalCacheData timeoutInterval:2];
    self.inviteRequest = [self.inviteSession dataTaskWithRequest:request completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
        dispatch_async(dispatch_get_main_queue(), ^{
            if (serial != self.inviteSerial) return;
            self.inviteRequest = nil;
            self.copying = NO;
            NSHTTPURLResponse *http = [response isKindOfClass:NSHTTPURLResponse.class] ? (NSHTTPURLResponse *)response : nil;
            NSArray *links = !error && http.statusCode == 200 && [http.URL isEqual:url] ? partnerLobbies(data, self.roomURL) : nil;
            [self showInvites:links];
            if (wanted && [links containsObject:wanted]) {
                self.inviteHint.stringValue = NSLocalizedString([self writeInvite:wanted] ? @"invite.copied" : @"invite.copyFailed", nil);
            } else if (wanted && links.count) {
                self.inviteHint.stringValue = NSLocalizedString(@"invite.changed", nil);
            }
        });
    }];
    [self.inviteRequest resume];
}

- (void)copyInvite:(id)sender {
    NSString *wanted = self.invitePicker.titleOfSelectedItem;
    if (!self.copying && wanted && [self.inviteLinks containsObject:wanted]) [self refreshInvitesForCopy:wanted];
}

- (void)stopInvites {
    ++self.inviteSerial;
    [self.inviteRequest cancel];
    self.inviteRequest = nil;
    [self.inviteTimer invalidate];
    self.inviteTimer = nil;
    [self.inviteSession invalidateAndCancel];
    self.inviteSession = nil;
    self.copying = NO;
    [self showInvites:@[]];
    self.inviteHint.stringValue = @"";
}

// Only request the loopback endpoint announced by this room.
- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task
        willPerformHTTPRedirection:(NSHTTPURLResponse *)response newRequest:(NSURLRequest *)request
        completionHandler:(void (^)(NSURLRequest *))completion {
    completion(nil);
}

- (void)startInvites {
    if (!self.inviteSession) {
        NSURLSessionConfiguration *config = NSURLSessionConfiguration.ephemeralSessionConfiguration;
        config.connectionProxyDictionary = @{};
        config.HTTPCookieStorage = nil;
        self.inviteSession = [NSURLSession sessionWithConfiguration:config delegate:self delegateQueue:nil];
    }
    [self refreshInvitesForCopy:nil];
    [self.inviteTimer invalidate];
    self.inviteTimer = [NSTimer scheduledTimerWithTimeInterval:3 repeats:YES block:^(__unused NSTimer *timer) {
        [self refreshInvitesForCopy:nil];
    }];
}

- (void)acceptLine:(NSString *)line {
    if ([line isEqual:@"已有房间正在运行。"]) self.reusedRoom = YES;
    NSString *prefix = @"Latchlight — local game / 本机游戏 ";
    if (![line hasPrefix:prefix]) return;
    NSURLComponents *address = [NSURLComponents componentsWithString:[line substringFromIndex:prefix.length]];
    if (![address.scheme isEqual:@"http"] || ![address.host isEqual:@"127.0.0.1"] ||
        (address.port && (address.port.integerValue < 1 || address.port.integerValue > 65535)) ||
        address.user || address.password || address.fragment || ![address.path isEqual:@"/"]) return;
    address.query = @"menu=1";
    self.roomURL = address.URL;
    self.status.stringValue = [NSString stringWithFormat:NSLocalizedString(@"room.ready", nil), self.roomURL.absoluteString];
    self.openButton.enabled = YES;
    [self startInvites];
    if (self.openLobbyOnLaunch) [self openGame:nil];
}

- (void)applicationDidFinishLaunching:(NSNotification *)note {
    self.openLobbyOnLaunch = ![NSProcessInfo.processInfo.arguments containsObject:@"--no-open"];
    NSMenu *menu = [NSMenu new];
    NSMenuItem *appItem = [NSMenuItem new];
    [menu addItem:appItem];
    appItem.submenu = [NSMenu new];
    [appItem.submenu addItemWithTitle:NSLocalizedString(@"app.quit", nil) action:@selector(terminate:) keyEquivalent:@"q"];
    NSApp.mainMenu = menu;
    [self buildWindow];
    [self.window center];
    [self.window makeKeyAndOrderFront:nil];
    [self launchHost];
}

- (void)buildWindow {
    self.window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 556, 228)
        styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable
        backing:NSBackingStoreBuffered defer:NO];
    self.window.releasedWhenClosed = NO;
    self.window.title = NSLocalizedString(@"window.title", nil);
    self.status = [NSTextField wrappingLabelWithString:NSLocalizedString(@"room.starting", nil)];
    self.status.selectable = YES;
    self.status.frame = NSMakeRect(24, 160, 508, 48);
    [self.window.contentView addSubview:self.status];
    self.openButton = [NSButton buttonWithTitle:NSLocalizedString(@"room.open", nil) target:self action:@selector(openGame:)];
    self.openButton.frame = NSMakeRect(20, 18, 146, 34);
    self.openButton.enabled = NO;
    [self.window.contentView addSubview:self.openButton];
    NSTextField *label = [NSTextField labelWithString:NSLocalizedString(@"invite.label", nil)];
    label.frame = NSMakeRect(24, 125, 515, 21);
    [self.window.contentView addSubview:label];
    self.invitePicker = [[NSPopUpButton alloc] initWithFrame:NSMakeRect(20, 92, 340, 28) pullsDown:NO];
    self.invitePicker.target = self;
    self.invitePicker.action = @selector(inviteSelectionChanged:);
    [self.invitePicker setAccessibilityLabel:label.stringValue];
    self.invitePicker.enabled = NO;
    [self.window.contentView addSubview:self.invitePicker];
    self.inviteButton = [NSButton buttonWithTitle:NSLocalizedString(@"invite.copy", nil) target:self action:@selector(copyInvite:)];
    self.inviteButton.frame = NSMakeRect(367, 90, 170, 32);
    self.inviteButton.enabled = NO;
    [self.window.contentView addSubview:self.inviteButton];
    self.inviteHint = [NSTextField wrappingLabelWithString:@""];
    self.inviteHint.frame = NSMakeRect(24, 51, 508, 36);
    [self.window.contentView addSubview:self.inviteHint];
}

- (void)launchHost {
    NSURL *resources = NSBundle.mainBundle.resourceURL;
    NSURL *game = [resources URLByAppendingPathComponent:@"Game" isDirectory:YES];
    NSTask *task = [NSTask new];
    self.host = task;
    task.executableURL = [NSBundle.mainBundle.bundleURL URLByAppendingPathComponent:@"Contents/Helpers/node"];
    task.currentDirectoryURL = game;
    task.arguments = @[@"--import", [resources URLByAppendingPathComponent:@"host-lifetime.mjs"].absoluteString,
                       @"tools/serve.mjs", @"--lan"];
    NSMutableDictionary *environment = [NSProcessInfo.processInfo.environment mutableCopy];
    environment[@"LATCHLIGHT_APP_PARENT"] = [@(getpid()) stringValue];
    task.environment = environment;
    NSPipe *output = [NSPipe pipe];
    task.standardOutput = output;
    task.standardError = output;
    NSError *error = nil;
    if (![task launchAndReturnError:&error]) {
        self.status.stringValue = [NSString stringWithFormat:NSLocalizedString(@"room.cannotStart", nil), error.localizedDescription];
        return;
    }
    // Read complete UTF-8 lines in order, including the final message on quick room reuse.
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
        FILE *stream = fdopen(dup(output.fileHandleForReading.fileDescriptor), "r");
        if (!stream) {
            if (task.running) [task terminate];
            dispatch_async(dispatch_get_main_queue(), ^{
                self.status.stringValue = NSLocalizedString(@"room.cannotRead", nil);
            });
            return;
        }
        char *buffer = NULL;
        size_t capacity = 0;
        NSString *last = @"";
        ssize_t count;
        while ((count = getline(&buffer, &capacity, stream)) > 0) {
            @autoreleasepool {
                NSString *line = [[NSString alloc] initWithBytes:buffer length:(NSUInteger)count encoding:NSUTF8StringEncoding];
                line = [line stringByTrimmingCharactersInSet:NSCharacterSet.newlineCharacterSet];
                if (line.length) {
                    last = line;
                    dispatch_async(dispatch_get_main_queue(), ^{ [self acceptLine:line]; });
                }
            }
        }
        free(buffer);
        fclose(stream);
        [task waitUntilExit];
        dispatch_async(dispatch_get_main_queue(), ^{
            if (self.reusedRoom && task.terminationStatus == 0 && self.roomURL) {
                // The existing room owns its lifecycle. Keep no stale launcher for that port.
                if (!self.openLobbyOnLaunch || self.browserOpened) [NSApp terminate:nil];
                else {
                    self.openButton.enabled = NO;
                    self.status.stringValue = [NSString stringWithFormat:NSLocalizedString(@"room.reused", nil), self.roomURL.absoluteString];
                }
            } else {
                [self stopInvites];
                self.openButton.enabled = NO;
                self.roomURL = nil;
                NSString *detail = hostErrorDetail(last);
                NSString *stopped = NSLocalizedString(@"room.stopped", nil);
                self.status.stringValue = detail.length ? [NSString stringWithFormat:@"%@\n%@", stopped, detail] : stopped;
            }
        });
    });
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)app { return YES; }
- (void)applicationWillTerminate:(NSNotification *)note {
    [self stopInvites];
    if (self.host.running) [self.host terminate];
}
@end

int main(void) {
    @autoreleasepool {
        NSApplication *app = [NSApplication sharedApplication];
        __attribute__((objc_precise_lifetime)) RoomHost *host = [RoomHost new];
        app.delegate = host;
        [app setActivationPolicy:NSApplicationActivationPolicyRegular];
        [app run];
    }
    return 0;
}
