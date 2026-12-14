CREATE TABLE users (
    id SERIAL PRIMARY KEY,
    nume VARCHAR(100) NOT NULL,
    email VARCHAR(100) UNIQUE NOT NULL,
    parola_hash VARCHAR(255) NOT NULL, 
    rol VARCHAR(20) CHECK (rol IN ('client', 'fotograf', 'admin')) NOT NULL
);

CREATE TABLE services (
    id SERIAL PRIMARY KEY,
    nume_serviciu VARCHAR(100) NOT NULL,
    pret DECIMAL(10, 2) NOT NULL,
    durata_minute INT NOT NULL,
    descriere TEXT,
    activ BOOLEAN DEFAULT TRUE 
);

CREATE TABLE clients (
    id SERIAL PRIMARY KEY,
    user_id INT UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    telefon VARCHAR(20)
);

CREATE TABLE photographers (
    id SERIAL PRIMARY KEY,
    user_id INT UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    specializare VARCHAR(100)
);

CREATE TABLE bookings (
    id SERIAL PRIMARY KEY,
    client_id INT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    service_id INT NOT NULL REFERENCES services(id) ON DELETE RESTRICT, --nu ste
    photographer_id INT REFERENCES photographers(id) ON DELETE SET NULL,
    data_ora TIMESTAMP NOT NULL,
    status VARCHAR(30) DEFAULT 'in_asteptare',
    CONSTRAINT chk_booking_status CHECK (status IN ('in_asteptare', 'confirmat', 'finalizat', 'anulat'))
);


CREATE TABLE reviews (
    id SERIAL PRIMARY KEY,
    booking_id INT UNIQUE NOT NULL REFERENCES bookings(id) ON DELETE CASCADE, -- O singură recenzie per programare
    rating INT NOT NULL CHECK (rating BETWEEN 1 AND 5),
    comentariu TEXT
);

-- Galeria de pe site
CREATE TABLE portfolio (
    id SERIAL PRIMARY KEY,
    titlu VARCHAR(100) NOT NULL,
    categorie VARCHAR(50) NOT NULL, 
    url_imagine VARCHAR(255) NOT NULL,
    descriere TEXT
);

-- index de performanta
CREATE INDEX idx_bookings_client ON bookings (client_id);
CREATE INDEX idx_bookings_photographer_date ON bookings (photographer_id, data_ora);
CREATE INDEX idx_bookings_date ON bookings (data_ora);

--fixtures
INSERT INTO users (nume, email, parola_hash, rol) VALUES 
('Maria Ivanov (Admin)', 'admin@mirraphotos.ro', '$2b$10$FakeHashPentruTest1234567890', 'admin'),
('Andrei Fotograf', 'fotograf@mirraphotos.ro', '$2b$10$FakeHashPentruTest1234567890', 'fotograf'),
('Ioana Client', 'ioana@yahoo.com', '$2b$10$FakeHashPentruTest1234567890', 'client');

INSERT INTO services (nume_serviciu, pret, durata_minute, descriere, activ) VALUES 
('Cununie Civilă + Nuntă', 2500.00, 480, 'Acoperire foto completă.', TRUE),
('Botez & Familie', 1200.00, 180, 'Amintiri calde și luminoase.', TRUE),
('Portret & Love Story', 600.00, 90, 'Sesiune foto relaxată.', TRUE);

INSERT INTO clients (user_id, telefon) VALUES (3, '0712345678');
INSERT INTO photographers (user_id, specializare) VALUES (2, 'Evenimente și Portrete');

-- programare de test
INSERT INTO bookings (client_id, service_id, photographer_id, data_ora, status) 
VALUES (1, 3, 1, '2026-11-20 14:00:00', 'confirmat');

INSERT INTO portfolio (titlu, categorie, url_imagine, descriere) VALUES 
('Claudia & Ciprian', 'Nunti & Cununii', '/images/nunta1.jpg', 'Eveniment la restaurant.'),
('Sedinta Foto Outdoor', 'Portrete', '/images/portret1.jpg', 'Cadre autentice în natură.');