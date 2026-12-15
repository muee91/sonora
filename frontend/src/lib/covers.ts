export interface PresetCoverItem {
  id: string
  url: string
  labelZh: string
  labelEn: string
}

export const MAX_SAVED_COVERS = 12

/** Built-in Sonora brand-visual album covers (default selection remains none / vinyl). */
export const PRESET_COVERS: PresetCoverItem[] = [
  { id: 'amber_wave', url: '/covers/sonora_amber_wave.jpg', labelZh: '声澜暖光', labelEn: 'Amber Wave' },
  { id: 'midnight_city', url: '/covers/sonora_midnight_city.jpg', labelZh: '霓虹夜航', labelEn: 'Midnight City' },
  { id: 'mist_folk', url: '/covers/sonora_mist_folk.jpg', labelZh: '雨窗民谣', labelEn: 'Rainy Window' },
  { id: 'ink_mist', url: '/covers/sonora_ink_mist.jpg', labelZh: '山雾古风', labelEn: 'Misty Peaks' },
  { id: 'vinyl_studio', url: '/covers/sonora_vinyl_studio.jpg', labelZh: '黑胶录音室', labelEn: 'Vinyl Studio' },
  { id: 'dawn_piano', url: '/covers/sonora_dawn_piano.jpg', labelZh: '晨光琴键', labelEn: 'Dawn Keys' },
]

export interface SavedUploadedCover {
  filename: string
  cover_url: string
  size_bytes: number
  mtime: number
}
