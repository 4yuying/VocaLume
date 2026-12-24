import React from 'react'

const strokes = {
  globe: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0M2.5 12h19M12 2.5c-5.4 4.8-5.4 14.2 0 19 5.4-4.8 5.4-14.2 0-19',
  inspector: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2M14 4v16',
  translate: 'M3 10v4m4-9v14m5-17v20m5-15v10m4-8v6',
  text: 'M4 5h16v11H9l-5 4zM8 9h8m-8 3h5',
  files: 'M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h4',
  subtitles: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2M7 12h4m3 0h3M7 16h2m3 0h5',
  models: 'M12 2 2 7l10 5 10-5zM2 12l10 5 10-5M2 17l10 5 10-5',
  more: 'M3 6h4m4 0h10M7 4h4v4H7zM3 12h10m4 0h4m-8-2h4v4h-4zM3 18h4m4 0h10M7 16h4v4H7z',
  voice: 'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0zM5 10v1a7 7 0 0 0 14 0v-1m-7 8v4m-4 0h8',
  swap: 'M3 8h17l-4-4M21 16H4l4 4',
  save: 'M5 3h12l4 4v14H3V3zM8 3v6h8V3M7 21v-7h10v7',
  history: 'M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v5l4 2',
  play: 'M6 4v16l13-8z',
  stop: 'M5 5h14v14H5z',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4'
}

export function ToolIcon({ name }: { name: keyof typeof strokes }): React.JSX.Element {
  return <svg aria-hidden="true" className="tool-icon" width="18" height="18" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
    <path d={strokes[name]} />
  </svg>
}
