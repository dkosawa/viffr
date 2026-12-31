import { useEffect, useState } from 'react';

export function TimeRemaining({ until, label }: { until: number; label: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [until]);
  const seconds = Math.max(0, Math.ceil((until - now) / 1000));
  const minutes = Math.ceil(seconds / 60), hours = Math.floor(minutes / 60);
  const remaining = hours ? `${hours}h${minutes % 60 ? ` ${minutes % 60}m` : ''}` : seconds >= 60 ? `${minutes}m` : `${seconds}s`;
  return <span className="time-remaining" title={`Expires ${new Date(until).toLocaleString()}`}>{label}: {seconds ? `${remaining} left` : 'expired'}</span>;
}
