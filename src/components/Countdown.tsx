import { useEffect, useState } from 'react';
import { parseTimestampUtcMs } from '../../shared/timezone.ts';

interface CountdownProps {
  targetDate: string;
}

export function Countdown({ targetDate }: CountdownProps) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const targetMs = parseTimestampUtcMs(targetDate);
  const diff = targetMs !== null ? Math.max(0, targetMs - now) : 0;

  if (targetMs === null || diff === 0) {
    return (
      <div className="text-sm font-medium text-emerald-400">
        Açılış Zamanı Geldi / Yayında
      </div>
    );
  }

  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diff / (1000 * 60 * 60)) % 24);
  const minutes = Math.floor((diff / (1000 * 60)) % 60);
  const seconds = Math.floor((diff / 1000) % 60);

  const units = [
    { label: 'Gün', value: days },
    { label: 'Saat', value: hours },
    { label: 'Dakika', value: minutes },
    { label: 'Saniye', value: seconds },
  ];

  return (
    <div className="grid grid-cols-4 gap-2 sm:gap-3">
      {units.map((u) => (
        <div
          key={u.label}
          className="rounded-lg bg-[#0B0D14] border border-white/[0.08] px-3 py-2.5 text-center"
        >
          <div className="font-mono-tabular text-xl sm:text-2xl font-semibold text-[#E8C966]">
            {String(u.value).padStart(2, '0')}
          </div>
          <div className="text-[11px] text-[#9A958C] mt-0.5">{u.label}</div>
        </div>
      ))}
    </div>
  );
}
