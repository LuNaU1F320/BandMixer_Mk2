import Foundation
import ImageIO
import UniformTypeIdentifiers

enum CoverArtwork {
    static func jpeg(file: URL) throws -> Data {
        guard let source = CGImageSourceCreateWithURL(file as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary) else {
            throw AppFailure("사진을 읽을 수 없습니다.")
        }
        return try jpeg(source: source)
    }
    static func jpeg(data: Data) throws -> Data {
        guard let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary) else {
            throw AppFailure("사진을 읽을 수 없습니다.")
        }
        return try jpeg(source: source)
    }
    private static func jpeg(source: CGImageSource) throws -> Data {
        let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: 1024]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
              let context = CGContext(data: nil, width: image.width, height: image.height, bitsPerComponent: 8,
                bytesPerRow: image.width * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else {
            throw AppFailure("커버로 사용할 수 없는 사진입니다.")
        }
        let rect = CGRect(x: 0, y: 0, width: image.width, height: image.height)
        context.setFillColor(CGColor(gray: 1, alpha: 1)); context.fill(rect); context.draw(image, in: rect)
        let output = NSMutableData()
        guard let opaque = context.makeImage(),
              let destination = CGImageDestinationCreateWithData(output as CFMutableData, UTType.jpeg.identifier as CFString, 1, nil) else {
            throw AppFailure("커버 이미지를 만들 수 없습니다.")
        }
        CGImageDestinationAddImage(destination, opaque, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { throw AppFailure("커버 이미지를 저장할 수 없습니다.") }
        return output as Data
    }

    // Optional artwork must not cause a successfully downloaded audio track to be discarded.
    static func download(_ url: URL, directory: URL, token: JobCancellation) async throws {
        try token.check()
        do {
            guard url.scheme?.lowercased() == "https" else { return }
            let configuration = URLSessionConfiguration.ephemeral
            configuration.timeoutIntervalForRequest = 10; configuration.timeoutIntervalForResource = 20
            let session = URLSession(configuration: configuration)
            defer { session.invalidateAndCancel() }
            let (bytes, response) = try await session.bytes(from: url)
            guard let http = response as? HTTPURLResponse, http.statusCode == 200,
                  http.url?.scheme?.lowercased() == "https", http.mimeType?.hasPrefix("image/") == true,
                  http.expectedContentLength <= 5 * 1024 * 1024 else { return }
            var data = Data()
            for try await byte in bytes {
                if data.count % 16384 == 0 { try token.check() }
                guard data.count < 5 * 1024 * 1024 else { return }
                data.append(byte)
            }
            try token.check()
            let image = try jpeg(data: data)
            try token.check()
            try image.write(to: directory.appendingPathComponent("cover.jpg"), options: .atomic)
        } catch {
            try token.check()
            if error is CancellationError { throw error }
            // No image is preferable to failing separation because of optional artwork.
        }
        try token.check()
    }
}
