import { ArrowUpRight, BedDouble, CarFront, ChevronRight, LockKeyhole, Plane, ShieldCheck } from 'lucide-react';

export type SearchCategory = 'flight' | 'car';

export const travelCategories = [
  { id: 'flight', name: 'Flights', action: 'Find a flight', example: '“Find a round trip from JFK to LAX.”', Icon: Plane },
  { id: 'car', name: 'Cars', action: 'Rent a car', example: '“Rent an automatic for five days.”', Icon: CarFront },
  { id: 'stay', name: 'Stays', action: 'Find a stay', example: 'Currently unavailable', Icon: BedDouble },
] as const;

export function TravelRequests({ onChoose, disabled, compact = false }: {
  onChoose: (category: SearchCategory) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  return (
    <div className={compact ? 'travel-choices' : 'travel-suggestions'}>
      {travelCategories.map(({ id, name, action, Icon, example }) => (
        <button key={id} type="button" disabled={disabled || id === 'stay'}
          onClick={() => { if (id !== 'stay') onChoose(id); }}>
          <span className="travel-chip"><Icon size={18} /></span>
          <strong>{compact ? action : name}</strong>
          {id === 'stay' ? <LockKeyhole size={15} /> : compact ? <ChevronRight size={17} /> : <ArrowUpRight size={17} />}
          {(!compact || id === 'stay') && <span className="travel-example">{example}</span>}
          {!compact && id !== 'stay' && <span className="sr-only">Start the voice assistant</span>}
        </button>
      ))}
    </div>
  );
}

export function SandboxNote() {
  return <p className="travel-note"><ShieldCheck size={16} /> Duffel sandbox · No real bookings or charges</p>;
}
