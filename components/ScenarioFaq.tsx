'use client';

import { ChevronDown } from 'lucide-react';
import {
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';

const questions = [
  { question: 'How do I start?', answer: 'Choose Start travel assistant and allow microphone access. The page does not start a call automatically. Sessions end after ten minutes.' },
  { question: 'What can I book?', answer: 'Flights and rental cars through Duffel test APIs. Flights support one or two fictional adults and do not support children. Stays are currently unavailable. Do not enter real identity or payment details. No real ticket, room, rental or charge is created.' },
  { question: 'Are these real destinations and prices?', answer: 'Flight sandbox schedules and prices are synthetic. Rental cars always use Duffel Test Drive’s special sandbox location at -24.38, -128.32, not actual inventory at a city or airport destination.' },
  { question: 'Can I click instead of speaking?', answer: 'Yes. Clicks and voice tools share the same server state. A selection is not a booking: review the quote and explicitly confirm it.' },
  { question: 'Why is a booking still processing?', answer: 'A separate worker submits your request. Checking result means the provider outcome is uncertain; do not submit again. Refresh your trip or ask the agent for status.' },
  { question: 'Can I cancel or reset?', answer: 'Review available cancellation terms and confirm separately. Provider restrictions may apply. Reset clears the test session after pending operations resolve; it does not cancel provider bookings.' },
  { question: 'Where is my trip saved?', answer: 'Redis stores this session’s state and operation tracking; Duffel stores sandbox bookings. This demo does not provide cross-device accounts or booking history.' },
  { question: 'What setup is required?', answer: 'Agora credentials, a Duffel test token with Flights and Cars access, Redis and a running worker. Missing configuration is shown honestly; the app does not invent successful reservations.' },
];

export function ScenarioFaq() {
  return (
    <DialogContent className="demo-inspector demo-faq-drawer">
      <DialogHeader className="demo-faq-heading">
        <DialogTitle>Frequently asked questions</DialogTitle>
        <DialogDescription>How to get started, what to ask, and what to expect.</DialogDescription>
      </DialogHeader>
      <div className="demo-faq-list">
        {questions.map(({ question, answer }) => (
          <details className="demo-faq-item" key={question}>
            <summary>
              <span>{question}</span>
              <ChevronDown className="demo-faq-chevron" size={16} aria-hidden="true" />
            </summary>
            <p>{answer}</p>
          </details>
        ))}
      </div>
    </DialogContent>
  );
}
