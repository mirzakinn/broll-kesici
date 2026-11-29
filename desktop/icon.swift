// Draws the app icon (lime tile with scissors) at every size macOS needs.
// Usage: icon <output.iconset>
import AppKit

let folder = URL(fileURLWithPath: CommandLine.arguments[1])
try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)

func draw(_ pixels: Int) -> Data {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels,
                               bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                               colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let s = CGFloat(pixels) / 1024
    let tile = NSBezierPath(roundedRect: NSRect(x: 100 * s, y: 100 * s, width: 824 * s, height: 824 * s),
                            xRadius: 186 * s, yRadius: 186 * s)
    NSGradient(starting: NSColor(srgbRed: 0.69, green: 0.86, blue: 0.29, alpha: 1),
               ending: NSColor(srgbRed: 0.82, green: 0.96, blue: 0.47, alpha: 1))!.draw(in: tile, angle: 90)

    // same shape as the scissors in the interface (24 x 24 grid, y pointing down)
    let k = 20 * s
    func p(_ x: CGFloat, _ y: CGFloat) -> NSPoint {
        NSPoint(x: 512 * s + (x - 11.5) * k, y: 512 * s - (y - 12) * k)
    }
    let path = NSBezierPath()
    for y in [CGFloat(6), 18] {
        let c = p(6, y)
        path.appendOval(in: NSRect(x: c.x - 3 * k, y: c.y - 3 * k, width: 6 * k, height: 6 * k))
    }
    for (a, b) in [(p(20, 4), p(8.1, 15.9)), (p(14.5, 14.5), p(20, 20)), (p(8.1, 8.1), p(12, 12))] {
        path.move(to: a)
        path.line(to: b)
    }
    path.lineWidth = 2 * k
    path.lineCapStyle = .round
    NSColor(srgbRed: 0.09, green: 0.125, blue: 0.012, alpha: 1).setStroke()
    path.stroke()
    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])!
}

for size in [16, 32, 128, 256, 512] {
    try draw(size).write(to: folder.appendingPathComponent("icon_\(size)x\(size).png"))
    try draw(size * 2).write(to: folder.appendingPathComponent("icon_\(size)x\(size)@2x.png"))
}
