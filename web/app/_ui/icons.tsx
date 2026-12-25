/** One icon set: 24px grid, 1.75 stroke, round joins. Decorative by default; the text beside them carries the name. */
const PATHS = {
  home: "M4 11.5 12 5l8 6.5M6 10v9h12v-9",
  intake: "M7 3h7l4 4v14H7zM14 3v4h4M12.5 11v6M9.5 14h6",
  requests: "M5 4h14v16l-2.3-1.5L14.3 20 12 18.5 9.7 20l-2.4-1.5L5 20zM9 9h6M9 13h6",
  review: "M9 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6M3.5 19c.6-3 2.7-4.5 5.500-4.500S13.900 16 14.500 19M15 7.200a3 3 0 0 1 0 5.600M17.200 14.900c1.800.700 3 2.100 3.400 4.100",
  scan: "M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8 8h3v3H8zM13.500 8H16v2.500M8 13.500V16h2.500M13.500 13.500H16V16h-2.500z",
  dashboard: "M5 11h14l-1.200 7.200a2 2 0 0 1-2 1.800H8.200a2 2 0 0 1-2-1.800zM3 11h18M9 7.500c0-1.500 1.300-1.500 1.300-3M13.700 7.500c0-1.500 1.300-1.500 1.300-3",
  verify: "M10 14a4 4 0 0 0 5.700 0l3-3A4 4 0 0 0 13 5.300l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  camera: "M4 8h3.500L9 5.500h6L16.500 8H20v11H4zM12 10a3.300 3.300 0 1 0 0 6.600 3.300 3.300 0 0 0 0-6.600",
  check: "M5 12.500 10 17.500 19.500 7",
  cross: "M6 6l12 12M18 6 6 18",
  alert: "M12 4 2.800 20h18.400zM12 10v4.500M12 17.300v.010",
  back: "M14.500 5.500 8 12l6.500 6.500",
  next: "M9.500 5.500 16 12l-6.500 6.500",
  search: "M10.500 4.500a6 6 0 1 0 0 12 6 6 0 0 0 0-12M15 15l5 5",
  print: "M7 9V4h10v5M7 17H4V9h16v8h-3M7 14h10v6H7z",
  copy: "M9 9h11v11H9zM15 9V4H4v11h5",
  pen: "M4 20l1-4.500L16 4.500 19.500 8 8.500 19z",
} as const;

export type IconName = keyof typeof PATHS;

export default function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={name === "more" ? 3 : 1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
