import { useId, useState } from 'react';

const WORDS = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'];

// 1-5 stars as a radio group, so it works with the keyboard and screen readers.
// readOnly shows a rating without letting anyone change it.
export default function StarRating({ value = 0, onChange, readOnly = false, label = 'Rating', size = 'md' }) {
  const name = useId();
  const [hover, setHover] = useState(0);
  const shown = hover || value || 0;

  if (readOnly) {
    return (
      <span className={`stars stars-${size}`} role="img" aria-label={value ? `${value} out of 5 stars` : 'Not rated'}>
        {[1, 2, 3, 4, 5].map((n) => (
          <span key={n} className={`star ${n <= value ? 'star-on' : ''}`} aria-hidden="true">★</span>
        ))}
      </span>
    );
  }

  return (
    <fieldset className={`stars stars-${size} stars-input`} onMouseLeave={() => setHover(0)}>
      <legend className="sr-only">{label}</legend>
      {[1, 2, 3, 4, 5].map((n) => (
        <label key={n} className={`star ${n <= shown ? 'star-on' : ''}`} onMouseEnter={() => setHover(n)}>
          <input
            type="radio"
            name={name}
            value={n}
            checked={value === n}
            onChange={() => onChange?.(n)}
            className="sr-only"
          />
          <span aria-hidden="true">★</span>
          <span className="sr-only">{n} star{n === 1 ? '' : 's'} – {WORDS[n]}</span>
        </label>
      ))}
      <span className="stars-word" aria-hidden="true">{WORDS[shown] || 'Optional'}</span>
    </fieldset>
  );
}
