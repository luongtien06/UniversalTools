/**
 * Universal Tools - Bundled SIL OFL 1.1 Vietnamese Static Font Manifest (Gate 2E)
 * Single source of truth for locally hosted static TTF fonts with pinned SHA-256 hashes.
 * Zero external font CDNs; zero variable fonts; verified 186/186 Vietnamese cmap coverage.
 */

export const FONT_MANIFEST_VERSION = '2026.11.26-ofl-v1';
export const FONT_ASSET_BASE_PATH = './assets/fonts';

export const FONT_ASSET_MANIFEST = Object.freeze({
  version: FONT_MANIFEST_VERSION,
  basePath: FONT_ASSET_BASE_PATH,
  families: Object.freeze({
    'be-vietnam-pro': Object.freeze({
      id: 'be-vietnam-pro',
      displayName: 'Be Vietnam Pro',
      category: 'sans-serif',
      license: 'SIL OFL 1.1',
      reservedFontName: null,
      licensePath: `${FONT_ASSET_BASE_PATH}/licenses/BeVietnamPro-OFL.txt`,
      styles: Object.freeze({
        regular: Object.freeze({
          file: 'BeVietnamPro-Regular.ttf',
          localPath: `${FONT_ASSET_BASE_PATH}/BeVietnamPro-Regular.ttf`,
          expectedSize: 132948,
          expectedSha256: 'CD1EF6E9D7DB28AD5CDB88A65CCBE693870E60D340B791F349D248342B4FE4C3'
        }),
        italic: Object.freeze({
          file: 'BeVietnamPro-Italic.ttf',
          localPath: `${FONT_ASSET_BASE_PATH}/BeVietnamPro-Italic.ttf`,
          expectedSize: 137244,
          expectedSha256: 'A33EBB3F68E0E260A7D3874D64259AD309971A2DAF969E7CE5F444D70BCE535F'
        }),
        bold: Object.freeze({
          file: 'BeVietnamPro-Bold.ttf',
          localPath: `${FONT_ASSET_BASE_PATH}/BeVietnamPro-Bold.ttf`,
          expectedSize: 140300,
          expectedSha256: '7F738FE5C43C8872807B20E2D30D42163618DE8A4DAF7F48A939ADAC32C16847'
        }),
        boldItalic: Object.freeze({
          file: 'BeVietnamPro-BoldItalic.ttf',
          localPath: `${FONT_ASSET_BASE_PATH}/BeVietnamPro-BoldItalic.ttf`,
          expectedSize: 137748,
          expectedSha256: 'A2A65BDF9B251BEB3D658AE691889D71CE63C0290940C87CA60B449CEB0BDAEE'
        })
      })
    }),
    'ibm-plex-serif': Object.freeze({
      id: 'ibm-plex-serif',
      displayName: 'IBM Plex Serif',
      category: 'serif',
      license: 'SIL OFL 1.1',
      reservedFontName: 'Plex',
      licensePath: `${FONT_ASSET_BASE_PATH}/licenses/IBMPlexSerif-OFL.txt`,
      styles: Object.freeze({
        regular: Object.freeze({
          file: 'IBMPlexSerif-Regular.ttf',
          localPath: `${FONT_ASSET_BASE_PATH}/IBMPlexSerif-Regular.ttf`,
          expectedSize: 163068,
          expectedSha256: 'E882EFA9C41949A528AC2369079EC5EF050C1C996BBD0BACCE3C3326D44CF80D'
        }),
        italic: Object.freeze({
          file: 'IBMPlexSerif-Italic.ttf',
          localPath: `${FONT_ASSET_BASE_PATH}/IBMPlexSerif-Italic.ttf`,
          expectedSize: 173004,
          expectedSha256: '4B75B38BE4673527231F49C48818D090C913D5042DD5C747B525BF6185D29ECB'
        }),
        bold: Object.freeze({
          file: 'IBMPlexSerif-Bold.ttf',
          localPath: `${FONT_ASSET_BASE_PATH}/IBMPlexSerif-Bold.ttf`,
          expectedSize: 163800,
          expectedSha256: '534C02C295999DD86E770457ECE1D43DB0DE9256DD98BF741426F63AE904209E'
        }),
        boldItalic: Object.freeze({
          file: 'IBMPlexSerif-BoldItalic.ttf',
          localPath: `${FONT_ASSET_BASE_PATH}/IBMPlexSerif-BoldItalic.ttf`,
          expectedSize: 173032,
          expectedSha256: '2A32B76AC19C1942BF5942DBBD2A1566E5F1AE9833E421EBCF36D3522715E153'
        })
      })
    })
  })
});
