-- Interruptor para la foto automática de las notas generadas (livery del equipo como referencia).
insert into public.feature_flags (key, label, description, enabled)
values ('news_images', 'Fotos automáticas en noticias',
        'Al armar una nota de sesión o crónica, se genera una foto del auto del equipo protagonista usando su livery cargada como referencia y se pone como imagen de la nota. Si falla, la nota sale sin foto como hasta ahora.',
        true)
on conflict (key) do nothing;
