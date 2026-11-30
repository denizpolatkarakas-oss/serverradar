interface ServerEmblemProps {
  variant?: string;
  size?: 'sm' | 'md' | 'lg';
}

export function ServerEmblem({ variant = 'dragon', size = 'md' }: ServerEmblemProps) {
  const dims =
    size === 'sm' ? 'w-9 h-9' : size === 'lg' ? 'w-16 h-16' : 'w-11 h-11';

  const renderGlyph = () => {
    switch (variant) {
      case 'blade':
        return (
          <path
            d="M20 7L23 11V24L26 26V28H21.5V33H18.5V28H14V26L17 24V11L20 7Z"
            fill="currentColor"
          />
        );
      case 'citadel':
        return (
          <path
            d="M11 31V17H14V13H17V17H23V13H26V17H29V31H22.5V24H17.5V31H11ZM13 11H16V9H13V11ZM24 11H27V9H24V11Z"
            fill="currentColor"
          />
        );
      case 'shadow':
        return (
          <path
            d="M20 7L29 20L20 33L11 20L20 7ZM20 13.5L15.5 20L20 26.5L24.5 20L20 13.5Z"
            fill="currentColor"
          />
        );
      case 'phoenix':
        return (
          <path
            d="M20 8C22 12 27 13 30 18C26 18 24 20 23 23C25 24 27 27 25 31C22 29 21 27 20 25C19 27 18 29 15 31C13 27 15 24 17 23C16 20 14 18 10 18C13 13 18 12 20 8Z"
            fill="currentColor"
          />
        );
      case 'crown':
        return (
          <path
            d="M10 27L12 13L17.5 19L20 11L22.5 19L28 13L30 27H10ZM10 29H30V31.5H10V29Z"
            fill="currentColor"
          />
        );
      case 'dragon':
      default:
        return (
          <path
            d="M20 8L27 14L24 21L28 26L20 32L12 26L16 21L13 14L20 8ZM20 13.5L17 17.5L20 23L23 17.5L20 13.5Z"
            fill="currentColor"
          />
        );
    }
  };

  return (
    <div
      className={`${dims} shrink-0 rounded-lg bg-[#11141E] border border-[#D4AF37]/35 flex items-center justify-center text-[#D4AF37] shadow-inner`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 40 40" className="w-3/4 h-3/4">
        <rect
          x="3"
          y="3"
          width="34"
          height="34"
          rx="6"
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.28"
          strokeWidth="1"
        />
        {renderGlyph()}
      </svg>
    </div>
  );
}
