import { useState } from 'react';
import { BookOpen } from 'lucide-react';
import { cn } from '../lib/utils.ts';

interface CoverArtworkProps {
  src: string;
  title: string;
  author?: string;
  accentHex?: string;
  className?: string;
  aspectClass?: string;
}

export function CoverArtwork({
  src,
  title,
  author,
  accentHex = '#D95D1E',
  className,
  aspectClass = 'aspect-[3/4]',
}: CoverArtworkProps) {
  const [failed, setFailed] = useState(false);

  return (
    <div
      className={cn(
        'relative overflow-hidden bg-[#EFECE5]',
        aspectClass,
        className
      )}
    >
      {!failed && src ? (
        <img
          src={src}
          alt={title}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        />
      ) : (
        <div
          className="flex h-full w-full flex-col justify-between p-6 text-white"
          style={{
            background: `linear-gradient(155deg, ${accentHex} 0%, #141413 100%)`,
          }}
        >
          <div className="flex items-center justify-between text-xs uppercase tracking-[0.18em] opacity-85">
            <span>Food Nest</span>
            <BookOpen className="h-4 w-4" />
          </div>
          <div className="space-y-2">
            <p className="font-serif text-2xl font-semibold leading-tight text-balance">
              {title}
            </p>
            {author ? <p className="text-xs opacity-80">{author}</p> : null}
          </div>
        </div>
      )}
    </div>
  );
}
