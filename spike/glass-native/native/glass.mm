// 在 Electron 窗口的网页层背后，按给定的位置垫几块系统毛玻璃。
//
// 网页技术模糊不到窗口背后的桌面，所以这一层必须是原生视图。
// macOS 26 及以上用公开的 NSGlassEffectView（液态玻璃），更早的系统退回 NSVisualEffectView。
// 所有函数都要在主线程调用——Electron 主进程的 JS 本来就跑在主线程上。

#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#include <node_api.h>
#include <objc/runtime.h>

static const void *kRegionViewsKey = &kRegionViewsKey;

static NSMutableArray<NSView *> *RegionViews(NSView *content) {
  NSMutableArray<NSView *> *views = objc_getAssociatedObject(content, kRegionViewsKey);
  if (!views) {
    views = [NSMutableArray array];
    objc_setAssociatedObject(content, kRegionViewsKey, views, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  }
  return views;
}

static void RemoveRegionViews(NSView *content) {
  NSMutableArray<NSView *> *views = RegionViews(content);
  for (NSView *view in views) [view removeFromSuperview];
  [views removeAllObjects];
}

// BrowserWindow.getNativeWindowHandle() 给的是一个装着 NSView* 的 Buffer
static NSView *ContentViewFromHandle(napi_env env, napi_value value) {
  bool isBuffer = false;
  if (napi_is_buffer(env, value, &isBuffer) != napi_ok || !isBuffer) return nil;
  void *data = nullptr;
  size_t length = 0;
  if (napi_get_buffer_info(env, value, &data, &length) != napi_ok) return nil;
  if (data == nullptr || length < sizeof(void *)) return nil;
  void *pointer = *reinterpret_cast<void **>(data);
  if (pointer == nullptr) return nil;
  NSView *view = (__bridge NSView *)pointer;
  return view.window.contentView ?: view;
}

static bool GetNumber(napi_env env, napi_value object, const char *key, double *out) {
  napi_value value;
  if (napi_get_named_property(env, object, key, &value) != napi_ok) return false;
  return napi_get_value_double(env, value, out) == napi_ok;
}

static NSString *GetString(napi_env env, napi_value value) {
  char buffer[32] = {0};
  size_t length = 0;
  if (napi_get_value_string_utf8(env, value, buffer, sizeof(buffer), &length) != napi_ok) return @"";
  return [NSString stringWithUTF8String:buffer];
}

// NSVisualEffectView 的圆角要靠一张可拉伸的蒙版图
static NSImage *RoundedMask(CGFloat radius) {
  CGFloat edge = radius * 2 + 1;
  NSImage *image = [NSImage imageWithSize:NSMakeSize(edge, edge)
                                  flipped:NO
                           drawingHandler:^BOOL(NSRect rect) {
                             [[NSColor blackColor] setFill];
                             [[NSBezierPath bezierPathWithRoundedRect:rect xRadius:radius yRadius:radius] fill];
                             return YES;
                           }];
  image.capInsets = NSEdgeInsetsMake(radius, radius, radius, radius);
  image.resizingMode = NSImageResizingModeStretch;
  return image;
}

static NSView *MakeRegionView(NSRect frame, CGFloat radius, NSString *style, bool *usedGlass) {
  if (![style isEqualToString:@"blur"]) {
    if (@available(macOS 26.0, *)) {
      NSGlassEffectView *glass = [[NSGlassEffectView alloc] initWithFrame:frame];
      glass.cornerRadius = radius;
      glass.style = [style isEqualToString:@"clear"] ? NSGlassEffectViewStyleClear : NSGlassEffectViewStyleRegular;
      *usedGlass = true;
      return glass;
    }
  }
  NSVisualEffectView *blur = [[NSVisualEffectView alloc] initWithFrame:frame];
  blur.material = NSVisualEffectMaterialHUDWindow;
  blur.blendingMode = NSVisualEffectBlendingModeBehindWindow;
  // 岛窗口从不成为活动窗口，不强制的话毛玻璃会变成一块灰
  blur.state = NSVisualEffectStateActive;
  blur.maskImage = RoundedMask(radius);
  return blur;
}

// 纯色块：面板的背景色。只圆下面两个角，上沿贴着岛的顶栏
static NSView *MakeFillView(NSRect frame, CGFloat radius, NSColor *color, bool bottomOnly) {
  NSView *view = [[NSView alloc] initWithFrame:frame];
  view.wantsLayer = YES;
  view.layer.backgroundColor = color.CGColor;
  view.layer.cornerRadius = radius;
  if (bottomOnly) {
    // 图层坐标的原点在左下角，MinY 就是下沿
    view.layer.maskedCorners = kCALayerMinXMinYCorner | kCALayerMaxXMinYCorner;
  }
  return view;
}

// 读 region.fill：[r, g, b, a]，各 0～1。没有这个字段就返回 nil
static NSColor *GetFill(napi_env env, napi_value region) {
  bool has = false;
  if (napi_has_named_property(env, region, "fill", &has) != napi_ok || !has) return nil;
  napi_value fill;
  if (napi_get_named_property(env, region, "fill", &fill) != napi_ok) return nil;
  bool isArray = false;
  if (napi_is_array(env, fill, &isArray) != napi_ok || !isArray) return nil;
  double channels[4] = {0, 0, 0, 1};
  for (uint32_t i = 0; i < 4; i++) {
    napi_value item;
    if (napi_get_element(env, fill, i, &item) != napi_ok) return nil;
    if (napi_get_value_double(env, item, &channels[i]) != napi_ok) return nil;
  }
  return [NSColor colorWithSRGBRed:channels[0] green:channels[1] blue:channels[2] alpha:channels[3]];
}

static bool GetBool(napi_env env, napi_value object, const char *key) {
  napi_value value;
  bool result = false;
  if (napi_get_named_property(env, object, key, &value) != napi_ok) return false;
  if (napi_get_value_bool(env, value, &result) != napi_ok) return false;
  return result;
}

static napi_value Throw(napi_env env, const char *message) {
  napi_throw_type_error(env, nullptr, message);
  return nullptr;
}

// describe(): { glassAvailable: boolean, osVersion: string }
static napi_value Describe(napi_env env, napi_callback_info /* info */) {
  bool glass = false;
  if (@available(macOS 26.0, *)) glass = true;
  NSOperatingSystemVersion v = NSProcessInfo.processInfo.operatingSystemVersion;
  NSString *version = [NSString stringWithFormat:@"%ld.%ld.%ld", (long)v.majorVersion, (long)v.minorVersion, (long)v.patchVersion];

  napi_value result, glassValue, versionValue;
  napi_create_object(env, &result);
  napi_get_boolean(env, glass, &glassValue);
  napi_create_string_utf8(env, version.UTF8String, NAPI_AUTO_LENGTH, &versionValue);
  napi_set_named_property(env, result, "glassAvailable", glassValue);
  napi_set_named_property(env, result, "osVersion", versionValue);
  return result;
}

// setRegions(handle, regions, style, visible): { kind: "glass" | "blur", count: number }
// regions 的坐标以窗口内容区左上角为原点，和网页里的坐标一致。
static napi_value SetRegions(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value args[4];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 4) return Throw(env, "setRegions(handle, regions, style, visible) 需要 4 个参数");

  NSView *content = ContentViewFromHandle(env, args[0]);
  if (!content) return Throw(env, "handle 不是有效的窗口句柄");

  bool isArray = false;
  napi_is_array(env, args[1], &isArray);
  if (!isArray) return Throw(env, "regions 必须是数组");
  uint32_t count = 0;
  napi_get_array_length(env, args[1], &count);

  NSString *style = GetString(env, args[2]);
  bool visible = false;
  napi_get_value_bool(env, args[3], &visible);

  RemoveRegionViews(content);
  NSMutableArray<NSView *> *views = RegionViews(content);
  bool usedGlass = false;
  CGFloat contentHeight = content.bounds.size.height;

  for (uint32_t i = 0; i < count; i++) {
    napi_value region;
    if (napi_get_element(env, args[1], i, &region) != napi_ok) continue;
    double x, y, width, height, radius;
    if (!GetNumber(env, region, "x", &x) || !GetNumber(env, region, "y", &y) ||
        !GetNumber(env, region, "width", &width) || !GetNumber(env, region, "height", &height) ||
        !GetNumber(env, region, "radius", &radius)) {
      continue;
    }
    if (width <= 0 || height <= 0) continue;
    // AppKit 的原点在左下角，除非视图声明自己是翻转的
    CGFloat appKitY = content.isFlipped ? y : contentHeight - y - height;
    NSRect frame = NSMakeRect(x, appKitY, width, height);
    NSColor *fill = GetFill(env, region);
    NSView *view = fill ? MakeFillView(frame, radius, fill, GetBool(env, region, "bottomOnly"))
                        : MakeRegionView(frame, radius, style, &usedGlass);
    view.alphaValue = visible ? 1.0 : 0.0;
    // 都在网页层之下（网页层是透明的，玻璃从透明处透出来）；
    // 彼此之间按数组顺序从下往上叠，所以背景色块要排在数组最前面
    NSView *previous = views.lastObject;
    if (previous) {
      [content addSubview:view positioned:NSWindowAbove relativeTo:previous];
    } else {
      [content addSubview:view positioned:NSWindowBelow relativeTo:nil];
    }
    [views addObject:view];
  }

  napi_value result, kindValue, countValue;
  napi_create_object(env, &result);
  napi_create_string_utf8(env, usedGlass ? "glass" : "blur", NAPI_AUTO_LENGTH, &kindValue);
  napi_create_uint32(env, (uint32_t)views.count, &countValue);
  napi_set_named_property(env, result, "kind", kindValue);
  napi_set_named_property(env, result, "count", countValue);
  return result;
}

// setVisible(handle, visible, durationMs)：淡入或淡出所有玻璃块
static napi_value SetVisible(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value args[3];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 3) return Throw(env, "setVisible(handle, visible, durationMs) 需要 3 个参数");

  NSView *content = ContentViewFromHandle(env, args[0]);
  if (!content) return Throw(env, "handle 不是有效的窗口句柄");
  bool visible = false;
  napi_get_value_bool(env, args[1], &visible);
  double durationMs = 0;
  napi_get_value_double(env, args[2], &durationMs);

  NSArray<NSView *> *views = [RegionViews(content) copy];
  [NSAnimationContext runAnimationGroup:^(NSAnimationContext *context) {
    context.duration = MAX(durationMs, 0) / 1000.0;
    for (NSView *view in views) view.animator.alphaValue = visible ? 1.0 : 0.0;
  }];
  return nullptr;
}

// clear(handle)：拿掉所有玻璃块
static napi_value Clear(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 1) return Throw(env, "clear(handle) 需要 1 个参数");
  NSView *content = ContentViewFromHandle(env, args[0]);
  if (!content) return Throw(env, "handle 不是有效的窗口句柄");
  RemoveRegionViews(content);
  return nullptr;
}

NAPI_MODULE_INIT() {
  napi_property_descriptor properties[] = {
      {"describe", nullptr, Describe, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"setRegions", nullptr, SetRegions, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"setVisible", nullptr, SetVisible, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"clear", nullptr, Clear, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports, sizeof(properties) / sizeof(properties[0]), properties);
  return exports;
}
