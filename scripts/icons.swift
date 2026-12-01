// 用途：把 server/assets/icons 下的 SVG 画成 app 要用的图标（docs/rules/11-assets.md §4 §5 §7）。
//       Dock 图标：iconset 十个尺寸 → Deskmate.icns（打包用），外加一张 1024 的 PNG（开发态 app.dock.setIcon 用）；
//       32 像素及以下用 app-icon-small.svg（简化版，细节在小尺寸下只会变成脏点）。
//       菜单栏图标：模板图 menubarTemplate.png（18）和 @2x（36），文件名以 Template 结尾系统才按菜单栏深浅反色。
//       照前身 acpp 的做法：仓库里只放源文件，图在构建时现画，生成物进 build/、不进 git。
// 用法：swift scripts/icons.swift <SVG 目录> <输出目录>     （make build 自动跑，源文件没变就跳过）
// 前置：macOS 自带的 AppKit（SVG 由系统画）和 iconutil，不需要 Electron、不需要新依赖。

import AppKit

let args = CommandLine.arguments
guard args.count == 3 else {
    FileHandle.standardError.write(Data("用法：swift scripts/icons.swift <SVG 目录> <输出目录>\n".utf8))
    exit(2)
}
let src = URL(fileURLWithPath: args[1], isDirectory: true)
let out = URL(fileURLWithPath: args[2], isDirectory: true)

func load(_ name: String) -> NSImage {
    let url = src.appendingPathComponent(name)
    guard let image = NSImage(contentsOf: url) else {
        FileHandle.standardError.write(Data("读不了 \(url.path)\n".utf8))
        exit(1)
    }
    return image
}

/// 按像素画：位图的点数等于像素数，不受显示器缩放影响
func render(_ image: NSImage, _ px: Int) -> Data {
    let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8,
        samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
        bytesPerRow: 0, bitsPerPixel: 0)!
    rep.size = NSSize(width: px, height: px)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    NSGraphicsContext.current?.imageInterpolation = .high
    image.draw(in: NSRect(x: 0, y: 0, width: px, height: px))
    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])!
}

func write(_ data: Data, _ url: URL) {
    do { try data.write(to: url) } catch {
        FileHandle.standardError.write(Data("写不了 \(url.path)：\(error)\n".utf8))
        exit(1)
    }
}

let app = load("app-icon.svg")
let small = load("app-icon-small.svg")
let menubar = load("menubar-icon.svg")

let fm = FileManager.default
try? fm.removeItem(at: out)
let iconset = out.appendingPathComponent("Deskmate.iconset", isDirectory: true)
try! fm.createDirectory(at: iconset, withIntermediateDirectories: true)

// iconutil 认的固定命名：icon_<点数>x<点数>[@2x].png
let specs: [(String, Int)] = [
    ("icon_16x16", 16), ("icon_16x16@2x", 32),
    ("icon_32x32", 32), ("icon_32x32@2x", 64),
    ("icon_128x128", 128), ("icon_128x128@2x", 256),
    ("icon_256x256", 256), ("icon_256x256@2x", 512),
    ("icon_512x512", 512), ("icon_512x512@2x", 1024),
]
for (name, px) in specs {
    write(render(px <= 32 ? small : app, px), iconset.appendingPathComponent("\(name).png"))
}
write(render(app, 1024), out.appendingPathComponent("app-icon.png"))
write(render(menubar, 18), out.appendingPathComponent("menubarTemplate.png"))
write(render(menubar, 36), out.appendingPathComponent("menubarTemplate@2x.png"))

let iconutil = Process()
iconutil.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
iconutil.arguments = ["-c", "icns", iconset.path, "-o", out.appendingPathComponent("Deskmate.icns").path]
try! iconutil.run()
iconutil.waitUntilExit()
guard iconutil.terminationStatus == 0 else {
    FileHandle.standardError.write(Data("iconutil 失败\n".utf8))
    exit(1)
}
print("图标已生成：\(out.path)")
