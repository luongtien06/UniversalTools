/**
 * Universal Tools - OCR Asset Manifest (WP-2.3.4 Gate 2B)
 * Single source of truth for pinned local OCR worker, WASM core variants,
 * and tessdata_fast language models established in Gate 2A.
 */

export const OCR_MANIFEST_VERSION = '2026.11.26-v7.0.0';

export const OCR_ASSET_BASE_PATH = './assets/ocr';

export const OCR_ASSET_MANIFEST = Object.freeze({
  version: OCR_MANIFEST_VERSION,
  basePath: OCR_ASSET_BASE_PATH,
  worker: Object.freeze({
    id: 'tesseract-worker',
    type: 'worker',
    localPath: `${OCR_ASSET_BASE_PATH}/worker.min.js`,
    expectedSize: 111307,
    expectedSha256: '576b7df7e3393e137e51849357c9adb53fe7ac1bb69bfa06cf3d61520f182c6d',
    compression: 'none',
    source: 'tesseract.js@7.0.0',
    revision: '7.0.0',
    license: 'Apache-2.0',
    licensePath: `${OCR_ASSET_BASE_PATH}/licenses/tesseract.js-LICENSE.md`,
    version: '7.0.0'
  }),
  coreDirectory: `${OCR_ASSET_BASE_PATH}/core/`,
  cores: Object.freeze([
    Object.freeze({
      id: 'tesseract-core-standard',
      type: 'wasm-core',
      variant: 'standard',
      localPath: `${OCR_ASSET_BASE_PATH}/core/tesseract-core.wasm.js`,
      expectedSize: 4687944,
      expectedSha256: '0bc6ce3e5fbbd0cd89706cf2fd70960e3372f4f01ee24265b26990808aaeb286',
      compression: 'none',
      source: 'tesseract.js-core@7.0.0',
      revision: '7.0.0',
      license: 'Apache-2.0',
      licensePath: `${OCR_ASSET_BASE_PATH}/licenses/tesseract.js-core-LICENSE.txt`,
      version: '7.0.0'
    }),
    Object.freeze({
      id: 'tesseract-core-lstm',
      type: 'wasm-core',
      variant: 'lstm',
      localPath: `${OCR_ASSET_BASE_PATH}/core/tesseract-core-lstm.wasm.js`,
      expectedSize: 3896484,
      expectedSha256: 'eef5f8b2f8e20e150680b20adaec4a60babafee3adbe8a94583c81fee46e8680',
      compression: 'none',
      source: 'tesseract.js-core@7.0.0',
      revision: '7.0.0',
      license: 'Apache-2.0',
      licensePath: `${OCR_ASSET_BASE_PATH}/licenses/tesseract.js-core-LICENSE.txt`,
      version: '7.0.0'
    }),
    Object.freeze({
      id: 'tesseract-core-simd',
      type: 'wasm-core',
      variant: 'simd',
      localPath: `${OCR_ASSET_BASE_PATH}/core/tesseract-core-simd.wasm.js`,
      expectedSize: 4690932,
      expectedSha256: '6b61ef4e911b5cf57e656bbfe983d6e2b3711a02dd164154ddda064566e8e09d',
      compression: 'none',
      source: 'tesseract.js-core@7.0.0',
      revision: '7.0.0',
      license: 'Apache-2.0',
      licensePath: `${OCR_ASSET_BASE_PATH}/licenses/tesseract.js-core-LICENSE.txt`,
      version: '7.0.0'
    }),
    Object.freeze({
      id: 'tesseract-core-simd-lstm',
      type: 'wasm-core',
      variant: 'simd-lstm',
      localPath: `${OCR_ASSET_BASE_PATH}/core/tesseract-core-simd-lstm.wasm.js`,
      expectedSize: 3899472,
      expectedSha256: 'c58b46a4c796c0b8afccf77591d5b875b6896b45d402bbce8caa6f5362447b38',
      compression: 'none',
      source: 'tesseract.js-core@7.0.0',
      revision: '7.0.0',
      license: 'Apache-2.0',
      licensePath: `${OCR_ASSET_BASE_PATH}/licenses/tesseract.js-core-LICENSE.txt`,
      version: '7.0.0'
    }),
    Object.freeze({
      id: 'tesseract-core-relaxedsimd',
      type: 'wasm-core',
      variant: 'relaxedsimd',
      localPath: `${OCR_ASSET_BASE_PATH}/core/tesseract-core-relaxedsimd.wasm.js`,
      expectedSize: 4697227,
      expectedSha256: '843074aa5bad1cc6421b74a86201768ced9f244795e4d81435435a61a40ce535',
      compression: 'none',
      source: 'tesseract.js-core@7.0.0',
      revision: '7.0.0',
      license: 'Apache-2.0',
      licensePath: `${OCR_ASSET_BASE_PATH}/licenses/tesseract.js-core-LICENSE.txt`,
      version: '7.0.0'
    }),
    Object.freeze({
      id: 'tesseract-core-relaxedsimd-lstm',
      type: 'wasm-core',
      variant: 'relaxedsimd-lstm',
      localPath: `${OCR_ASSET_BASE_PATH}/core/tesseract-core-relaxedsimd-lstm.wasm.js`,
      expectedSize: 3905767,
      expectedSha256: '861a536cf9ef8e63cb644d57bab39c388f37f7d6b6f60024b741c5f6b39a59b3',
      compression: 'none',
      source: 'tesseract.js-core@7.0.0',
      revision: '7.0.0',
      license: 'Apache-2.0',
      licensePath: `${OCR_ASSET_BASE_PATH}/licenses/tesseract.js-core-LICENSE.txt`,
      version: '7.0.0'
    })
  ]),
  tessdataDirectory: `${OCR_ASSET_BASE_PATH}/tessdata`,
  models: Object.freeze({
    vie: Object.freeze({
      id: 'tesseract-vie',
      type: 'language-model',
      language: 'vie',
      displayName: 'Vietnamese (tessdata_fast)',
      modelFamily: 'tessdata_fast',
      localPath: `${OCR_ASSET_BASE_PATH}/tessdata/vie.traineddata.gz`,
      compression: 'gzip',
      expectedCompressedSize: 422083,
      expectedCompressedSha256: '4a704daad72203ca8265a69a4b67546f8daae8b67fc7a8a6af34e0b43f1e0047',
      expectedRawSize: 531275,
      expectedRawSha256: '79df64caf7bcfb2a27df5042ecb6121e196eada34da774956995747636d5bfa1',
      source: 'https://github.com/tesseract-ocr/tessdata_fast',
      revision: '87416418657359cb625c412a48b6e1d6d41c29bd',
      license: 'Apache-2.0',
      licensePath: `${OCR_ASSET_BASE_PATH}/licenses/tessdata_fast-LICENSE.txt`,
      version: '4.1.0-87416418'
    }),
    eng: Object.freeze({
      id: 'tesseract-eng',
      type: 'language-model',
      language: 'eng',
      displayName: 'English (tessdata_fast)',
      modelFamily: 'tessdata_fast',
      localPath: `${OCR_ASSET_BASE_PATH}/tessdata/eng.traineddata.gz`,
      compression: 'gzip',
      expectedCompressedSize: 1962155,
      expectedCompressedSha256: 'b130d16b69e3888bc099133991a50a5b50e1da0e3ff6ca31a5496fab0fb386c3',
      expectedRawSize: 4113088,
      expectedRawSha256: '7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2',
      source: 'https://github.com/tesseract-ocr/tessdata_fast',
      revision: '87416418657359cb625c412a48b6e1d6d41c29bd',
      license: 'Apache-2.0',
      licensePath: `${OCR_ASSET_BASE_PATH}/licenses/tessdata_fast-LICENSE.txt`,
      version: '4.1.0-87416418'
    })
  })
});
