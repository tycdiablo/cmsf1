-- Panel → Circuitos: duración de cada compuesto por circuito (fracción de la carrera
-- simulada hasta el "bajón"/cliff de cada goma). Ej.: {"S":0.3,"M":0.5,"H":0.72,"I":0.6,"W":0.8}.
-- Si es null o falta un compuesto, el motor usa sus valores por defecto (los de siempre).
-- Lo leen live.js y engine.js vía input.circuit.tyre_life (lo arma simulate-race).
alter table public.circuits add column if not exists tyre_life jsonb;

comment on column public.circuits.tyre_life is 'Vida útil por compuesto como fracción de la carrera simulada (S/M/H/I/W). Null = defaults del motor.';
