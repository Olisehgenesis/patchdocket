export type IconName = "branch" | "check" | "copy" | "pin" | "spark" | "download";

export function Icon({ name }: { name: IconName }) {
  const paths = {
    branch: <path d="M6 3v10a4 4 0 0 0 4 4h5m0 0-3-3m3 3-3 3M6 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z" />,
    check: <path d="m4 10 4 4 8-9" />,
    copy: (
      <>
        <rect x="7" y="7" width="10" height="10" rx="2" />
        <path d="M13 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2" />
      </>
    ),
    pin: (
      <>
        <path d="M12 21s6-5.1 6-11a6 6 0 1 0-12 0c0 5.9 6 11 6 11Z" />
        <circle cx="12" cy="10" r="2" />
      </>
    ),
    spark: <path d="m12 2 1.5 5.5L19 9l-5.5 1.5L12 16l-1.5-5.5L5 9l5.5-1.5L12 2Z" />,
    download: (
      <>
        <path d="M12 4v11" />
        <path d="m7 11 5 5 5-5" />
        <path d="M5 19h14" />
      </>
    )
  };
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      {paths[name]}
    </svg>
  );
}
