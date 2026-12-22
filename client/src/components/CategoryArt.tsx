const art = {
  Books: (
    <g transform="rotate(-10 48 44)">
      <path d="M20 40H78Q64 51 78 63H20Q4 52 20 40Z" fill="#fffdf5" />
      <path d="M77 40H21Q5 52 21 64H77" strokeWidth="7" stroke="#6841c9" />
      <path d="M19 36H80M80 68H19Q-1 53 19 36M80 44H23Q12 52 23 60H80" />
      <path d="M25 15H77Q92 26 77 37H25Q36 26 25 15Z" fill="#ffb34f" />
      <path d="M27 20H73Q81 26 73 32H27Z" fill="#fffdf5" strokeWidth="2" />
      <path d="M46 26H57V48L51 44L46 48Z" fill="#ff7857" />
    </g>
  ),
  Electronics: (
    <g transform="rotate(12 48 40)">
      <path
        d="M13 51V38A35 35 0 0 1 83 38V51H74V38A26 26 0 0 0 22 38V51Z"
        fill="#ff8d5d"
      />
      <rect x="9" y="37" width="23" height="29" rx="11" fill="#ff8d5d" />
      <rect x="64" y="37" width="23" height="29" rx="11" fill="#ff8d5d" />
      <rect x="23" y="31" width="13" height="40" rx="6" fill="#5f4e95" />
      <rect x="60" y="31" width="13" height="40" rx="6" fill="#5f4e95" />
      <path d="M15 47V53M74 24Q67 11 52 9" stroke="white" />
    </g>
  ),
  Furniture: (
    <g>
      <path d="M23 57L20 72H28L32 57M64 57L68 72H76L73 57" fill="#eba868" />
      <rect x="17" y="9" width="62" height="47" rx="14" fill="#7bd5b8" />
      <path
        d="M25 42H71V36C71 25 88 25 88 36V55Q88 64 79 64H17Q8 64 8 55V36C8 25 25 25 25 36Z"
        fill="#45b198"
      />
      <rect x="24" y="40" width="48" height="15" rx="6" fill="#b3eed9" />
      <path d="M38 24h1M57 24h1" strokeWidth="4" />
    </g>
  ),
  Clothing: (
    <g transform="rotate(9 48 40)">
      <path
        d="M35 8L12 18L4 38L22 46L26 38V69H70V38L74 46L92 38L84 18L61 8Q48 23 35 8Z"
        fill="#ff916e"
      />
      <path
        d="M31 10Q48 36 65 10M7 32L24 40M89 32L72 40M27 62H69"
        strokeWidth="2"
      />
      <path
        d="M48 28L52 36L61 37L54 44L56 53L48 49L40 53L42 44L35 37L44 36Z"
        fill="#fff6ca"
        strokeWidth="2"
      />
    </g>
  ),
  Sports: (
    <g transform="rotate(-25 48 40)">
      <circle cx="48" cy="40" r="34" fill="#ff9b4b" />
      <path d="M14 40H82M48 6V74M25 15C46 26 46 54 25 65M71 15C50 26 50 54 71 65" />
      <path d="M23 31L27 25" stroke="#fff9ce" strokeWidth="4" />
    </g>
  ),
  Other: (
    <g transform="rotate(-7 48 40)">
      <path d="M16 28V61L48 74L80 61V28" fill="#efab45" />
      <path d="M16 28L48 15L80 28L48 41Z" fill="#b17236" />
      <path
        d="M16 28L7 17L38 5L48 15L58 5L89 17L80 28L91 40L60 53L48 41L36 53L5 40Z"
        fill="#ffd773"
      />
      <path d="M16 28L48 41L80 28M48 41V73M25 55L33 58" />
    </g>
  ),
};

export function CategoryArt({ name }: { name: keyof typeof art }) {
  return (
    <svg
      aria-hidden="true"
      className="h-16 w-20 motion-safe:transition-transform motion-safe:group-hover:-translate-y-1"
      viewBox="0 0 96 80"
      fill="none"
      stroke="#241e3a"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <ellipse
        cx="48"
        cy="72"
        rx="33"
        ry="4"
        fill="#241e3a"
        opacity=".12"
        stroke="none"
      />
      {art[name]}
    </svg>
  );
}
