import { greetingForHour, karachiHourOf } from '@/lib/time';

interface GreetingProps {
  name: string;
}

/** Time-of-day greeting ("Good morning, Bilal!") based on the clinic's Pakistan clock. */
export default function Greeting({ name }: GreetingProps) {
  return (
    <>
      {greetingForHour(karachiHourOf(new Date()))}, {name}!
    </>
  );
}
