import type { SVGProps } from "react";

type P = SVGProps<SVGSVGElement> & { size?: number };

function make(d: string | string[], displayName: string, fill = false) {
  const paths = Array.isArray(d) ? d : [d];
  function Icon({ size = 20, ...rest }: P) {
    return (
      <svg
        viewBox="0 0 24 24"
        width={size}
        height={size}
        aria-hidden="true"
        focusable="false"
        fill={fill ? "currentColor" : "none"}
        stroke={fill ? "none" : "currentColor"}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
        {...rest}
      >
        {paths.map((p) => (
          <path key={p} d={p} />
        ))}
      </svg>
    );
  }
  Icon.displayName = displayName;
  return Icon;
}

export const IconCheck = make("M5 12.5 10 17.5 19 7", "IconCheck");
export const IconChevron = make("m6 9 6 6 6-6", "IconChevron");
export const IconChevronLeft = make("m15 18-6-6 6-6", "IconChevronLeft");
export const IconChevronRight = make("m9 6 6 6-6 6", "IconChevronRight");
export const IconCalendar = make(
  [
    "M8 2v4",
    "M16 2v4",
    "M4 8h16",
    "M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z",
  ],
  "IconCalendar"
);
export const IconClock = make(
  ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z", "M12 7v5l3.5 2"],
  "IconClock"
);
export const IconArrowLeft = make("M19 12H5m0 0 6-6m-6 6 6 6", "IconArrowLeft");
export const IconArrowRight = make("M5 12h14m0 0-6-6m6 6-6 6", "IconArrowRight");
export const IconX = make("M6 6l12 12M18 6 6 18", "IconX");
export const IconPlus = make("M12 5v14M5 12h14", "IconPlus");
export const IconMinus = make("M5 12h14", "IconMinus");
export const IconSearch = make(
  ["M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Z", "m20 20-3.5-3.5"],
  "IconSearch"
);
export const IconAlert = make(
  [
    "M12 8v5",
    "M12 16.5v.01",
    "M10.3 3.9 2.6 17.2A2 2 0 0 0 4.3 20h15.4a2 2 0 0 0 1.7-2.8L13.7 3.9a2 2 0 0 0-3.4 0Z",
  ],
  "IconAlert"
);
export const IconInfo = make(
  ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z", "M12 11v5", "M12 8v.01"],
  "IconInfo"
);
export const IconCheckCircle = make(
  ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z", "m8 12.5 2.8 2.8L16.5 9.5"],
  "IconCheckCircle"
);
export const IconLogout = make(
  ["M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3", "M10 17l-5-5 5-5", "M5 12h11"],
  "IconLogout"
);
export const IconMore = make(["M5 12h.01", "M12 12h.01", "M19 12h.01"], "IconMore");
export const IconMenu = make(["M4 7h16", "M4 12h16", "M4 17h10"], "IconMenu");
export const IconDownload = make(["M12 4v11", "m7 10 5 5 5-5", "M5 20h14"], "IconDownload");
export const IconSend = make(["M21 3 10 14", "M21 3l-7 18-4-7-7-4 18-7Z"], "IconSend");
export const IconImage = make(
  [
    "M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z",
    "m4 16 5-5 5 5",
    "m13 14 2-2 5 5",
    "M15.5 8.5h.01",
  ],
  "IconImage"
);
export const IconExternal = make(
  ["M14 4h6v6", "M20 4 11 13", "M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"],
  "IconExternal"
);
export const IconEdit = make(
  ["M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4 11.5-11.5Z", "m14 6 4 4"],
  "IconEdit"
);
export const IconExpand = make(
  ["M15 3h6v6", "M9 21H3v-6", "M21 3l-7 7", "M3 21l7-7"],
  "IconExpand"
);
export const IconCollapse = make(
  ["M4 14h6v6", "M20 10h-6V4", "M14 10l7-7", "M3 21l7-7"],
  "IconCollapse"
);
export const IconStar = make(
  "M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9L12 3.5Z",
  "IconStar",
  true
);
export const IconBell = make(
  ["M6 9a6 6 0 1 1 12 0c0 4 1.5 6 2 7H4c.5-1 2-3 2-7Z", "M10 20a2 2 0 0 0 4 0"],
  "IconBell"
);
export const IconQr = make(
  [
    "M4 4h6v6H4z",
    "M14 4h6v6h-6z",
    "M4 14h6v6H4z",
    "M14 14h2v2h-2z",
    "M18 14h2",
    "M14 18h2",
    "M18 18h2v2",
    "M20 14v2",
  ],
  "IconQr"
);

/* Dashboard navigation */
export const IconOrders = make(["M4 5h16v14H4z", "M4 9h16", "M9 9v10"], "IconOrders");
export const IconCalls = IconBell;
export const IconTables = make(
  ["M4 10h16", "M6 10v9", "M18 10v9", "M8 6h8l2 4H6l2-4Z"],
  "IconTables"
);
export const IconBranches = make(
  ["M4 20V9l8-5 8 5v11", "M9 20v-6h6v6", "M3 20h18"],
  "IconBranches"
);
export const IconMenuBook = make(
  [
    "M4 5.5A1.5 1.5 0 0 1 5.5 4H19v15H5.5A1.5 1.5 0 0 0 4 20.5v-15Z",
    "M4 20.5A1.5 1.5 0 0 1 5.5 19H19",
    "M8 8h7",
    "M8 11.5h5",
  ],
  "IconMenuBook"
);
export const IconTicket = make(
  ["M4 8a2 2 0 0 0 0 4 2 2 0 0 1 0 4v2h16v-2a2 2 0 0 1 0-4 2 2 0 0 0 0-4V6H4v2Z", "M14 6v12"],
  "IconTicket"
);
export const IconUsers = make(
  [
    "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z",
    "M2.5 20a6.5 6.5 0 0 1 13 0",
    "M16 3.5a4 4 0 0 1 0 7.5",
    "M18 14a6 6 0 0 1 3.5 6",
  ],
  "IconUsers"
);
export const IconMegaphone = make(
  ["M4 10v4a1 1 0 0 0 1 1h3l7 4V5L8 9H5a1 1 0 0 0-1 1Z", "M19 9a3 3 0 0 1 0 6", "M8 15l1 5"],
  "IconMegaphone"
);
export const IconChart = make(
  ["M4 20V4", "M4 20h16", "M8 16v-4", "M12 16V8", "M16 16v-6"],
  "IconChart"
);
export const IconReceipt = make(
  ["M6 3h12v18l-3-2-3 2-3-2-3 2V3Z", "M9 8h6", "M9 12h6", "M9 16h3"],
  "IconReceipt"
);
export const IconChat = make("M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.2A8 8 0 1 1 20 12Z", "IconChat");
export const IconStaff = make(
  ["M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z", "M4 21a8 8 0 0 1 16 0"],
  "IconStaff"
);
export const IconSettings = make(
  [
    "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
    "M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z",
  ],
  "IconSettings"
);

export const IconShield = make(
  ["M12 3 5 6v5c0 4.4 3 8.3 7 10 4-1.7 7-5.6 7-10V6l-7-3Z", "m9 12 2 2 4-4"],
  "IconShield"
);

export const IconKey = make(
  [
    "M15.5 7.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
    "M12.5 10.5 4 19v2h3v-2h2v-2h2l2.2-2.2",
    "M14 9.5l.01 0",
  ],
  "IconKey"
);

export const IconLock = make(
  [
    "M6 10h12a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1Z",
    "M8 10V7a4 4 0 1 1 8 0v3",
    "M12 14v3",
  ],
  "IconLock"
);

export const IconPrinter = make(
  [
    "M6 9V4h12v5",
    "M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2",
    "M6 14h12v6H6z",
  ],
  "IconPrinter"
);

export const IconKitchen = make(
  ["M3 5h18v12H3z", "M8 21h8", "M12 17v4", "M7 9h4", "M7 13h6", "M15 9h2"],
  "IconKitchen"
);

export const IconVolume = make(
  ["M11 5 6 9H3v6h3l5 4V5Z", "M15.5 8.5a5 5 0 0 1 0 7", "M18.5 5.5a9 9 0 0 1 0 13"],
  "IconVolume"
);

export const IconVolumeOff = make(
  ["M11 5 6 9H3v6h3l5 4V5Z", "m22 9-6 6", "m16 9 6 6"],
  "IconVolumeOff"
);

export const IconUndo = make(["M9 14 4 9l5-5", "M4 9h10.5a5.5 5.5 0 0 1 0 11H11"], "IconUndo");

export const IconPin = make(
  [
    "M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21Z",
    "M12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z",
  ],
  "IconPin"
);

export const IconCrosshair = make(
  [
    "M12 19a7 7 0 1 0 0-14 7 7 0 0 0 0 14Z",
    "M12 2v3",
    "M12 19v3",
    "M2 12h3",
    "M19 12h3",
    "M12 13.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z",
  ],
  "IconCrosshair"
);

export const IconBike = make(
  [
    "M5.5 18a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
    "M18.5 18a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
    "M5.5 15 9 8h5l3 7",
    "M9 8l2.5 7h7",
    "M14 5h2.5l1.5 3",
  ],
  "IconBike"
);

export const IconBag = make(["M5 8h14l-1 12H6L5 8Z", "M9 8V6a3 3 0 0 1 6 0v2"], "IconBag");
