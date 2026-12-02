// Renders the BrainOS app icon (graphite tile, muted-mint knowledge graph) into an .iconset. No gradients.
import AppKit
let out = CommandLine.arguments[1]
try? FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true)
func draw(_ px: Int) -> Data {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState(); NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let s = CGFloat(px), inset = s * 0.09, tile = NSRect(x: inset, y: inset, width: s - 2 * inset, height: s - 2 * inset)
    NSColor(red: 0x1B/255, green: 0x1F/255, blue: 0x1C/255, alpha: 1).setFill()
    NSBezierPath(roundedRect: tile, xRadius: tile.width * 0.225, yRadius: tile.width * 0.225).fill()
    NSColor(red: 0x35/255, green: 0x3D/255, blue: 0x37/255, alpha: 1).setStroke()
    let border = NSBezierPath(roundedRect: tile.insetBy(dx: s * 0.004, dy: s * 0.004), xRadius: tile.width * 0.22, yRadius: tile.width * 0.22); border.lineWidth = max(1, s * 0.008); border.stroke()
    let mint = NSColor(red: 0x8E/255, green: 0xBF/255, blue: 0xA6/255, alpha: 1)
    let c = NSPoint(x: s / 2, y: s / 2), r = s * 0.24
    let pts: [NSPoint] = (0..<6).map { i in let a = Double(i) * .pi / 3 + .pi / 6; return NSPoint(x: c.x + r * cos(a), y: c.y + r * sin(a)) }
    let edges = NSBezierPath(); edges.lineWidth = s * 0.022; edges.lineCapStyle = .round
    for (i, p) in pts.enumerated() { edges.move(to: c); edges.line(to: p); edges.move(to: p); edges.line(to: pts[(i + 1) % 6]) }
    mint.withAlphaComponent(0.55).setStroke(); edges.stroke()
    mint.setFill()
    for p in pts { let d = s * 0.075; NSBezierPath(ovalIn: NSRect(x: p.x - d / 2, y: p.y - d / 2, width: d, height: d)).fill() }
    let cd = s * 0.13; NSBezierPath(ovalIn: NSRect(x: c.x - cd / 2, y: c.y - cd / 2, width: cd, height: cd)).fill()
    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])!
}
for (name, px) in [("16x16", 16), ("16x16@2x", 32), ("32x32", 32), ("32x32@2x", 64), ("128x128", 128), ("128x128@2x", 256), ("256x256", 256), ("256x256@2x", 512), ("512x512", 512), ("512x512@2x", 1024)] {
    try! draw(px).write(to: URL(fileURLWithPath: "\(out)/icon_\(name).png"))
}
