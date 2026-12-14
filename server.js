
const express = require('express');
const { Pool, types } = require('pg');
const path = require('path');
const bcrypt = require('bcryptjs');
const session = require('express-session');
require('dotenv').config();

const app = express();
const PORT = 3000;

app.use(express.json());

// Păstrăm data și ora din PostgreSQL
types.setTypeParser(1114, value => value);

// ==========================================
// CONEXIUNEA LA BAZA DE DATE
// ==========================================

const pool = new Pool({
    user: process.env.DB_USER || 'postgres',
    host: process.env.DB_HOST || 'localhost',
    database: process.env.DB_NAME || 'mirra_photos',
    password: process.env.DB_PASSWORD,
    port: Number(process.env.DB_PORT || 5432)
});

// ==========================================
// SESIUNI
// ==========================================

if (!process.env.SESSION_SECRET ||
    process.env.SESSION_SECRET.length < 32) {
    throw new Error(
        'SESSION_SECRET trebuie configurat în .env'
    );
}

app.use(session({
    name: 'mirra.sid',
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        sameSite: 'strict',
        secure: false,
        maxAge: 24 * 60 * 60 * 1000
    }
}));

const roles = ['client', 'fotograf', 'admin'];

const statuses = [
    'in_asteptare',
    'confirmat',
    'finalizat',
    'anulat'
];

// ==========================================
// FUNCȚII AJUTĂTOARE
// ==========================================

function databaseError(err, res) {
    console.error('Eroare PostgreSQL:', err.message);

    if (err.code === '23505') {
        return res.status(409).json({
            error: 'Această valoare există deja.'
        });
    }

    if (err.code === '23503') {
        return res.status(409).json({
            error: 'Referință invalidă sau date asociate.'
        });
    }

    if (['23502', '23514', '22P02',
        '22007', '22008', '22003'].includes(err.code)) {
        return res.status(400).json({
            error: 'Date invalide sau incomplete.'
        });
    }

    res.status(500).json({
        error: 'Eroare la baza de date.'
    });
}

function validId(value) {
    const id = Number(value);

    return Number.isSafeInteger(id) && id > 0
        ? id
        : null;
}

function validPassword(value) {
    return typeof value === 'string' &&
        value.length >= 8 &&
        Buffer.byteLength(value, 'utf8') <= 72;
}

function validDate(value) {
    return typeof value === 'string' &&
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value);
}

// Citim utilizatorul din PostgreSQL
// la fiecare cerere autentificată.

app.use(['/api', '/admin'], async (req, res, next) => {
    if (!req.session.userId) {
        return next();
    }

    try {
        const result = await pool.query(
            `SELECT id, nume, email, rol
             FROM users
             WHERE id = $1`,
            [req.session.userId]
        );

        if (result.rows.length) {
            req.user = result.rows[0];
        } else {
            req.session.userId = null;
        }

        next();

    } catch (err) {
        databaseError(err, res);
    }
});

function requireLogin(req, res, next) {
    if (!req.user) {
        return res.status(401).json({
            error: 'Trebuie să te autentifici.'
        });
    }

    next();
}

function requireRole(...allowedRoles) {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({
                error: 'Trebuie să te autentifici.'
            });
        }

        if (!allowedRoles.includes(req.user.rol)) {
            return res.status(403).json({
                error: 'Nu ai permisiunea necesară.'
            });
        }

        next();
    };
}

function createSession(req, userId) {
    return new Promise((resolve, reject) => {
        req.session.regenerate(err => {
            if (err) return reject(err);

            req.session.userId = userId;

            req.session.save(err => {
                if (err) return reject(err);
                resolve();
            });
        });
    });
}

// ==========================================
// ETAPA 3 - ÎNREGISTRARE
// ==========================================

app.post('/api/auth/register', async (req, res) => {
    const { nume, email, parola, telefon } = req.body || {};

    if (
        typeof nume !== 'string' ||
        nume.trim().length < 2 ||
        nume.trim().length > 100 ||
        typeof email !== 'string' ||
        email.length > 100 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        !validPassword(parola) ||
        (telefon != null &&
            (typeof telefon !== 'string' ||
                telefon.length > 20))
    ) {
        return res.status(400).json({
            error: 'Completează corect datele. Parola trebuie să aibă minimum 8 caractere.'
        });
    }

    let connection;

    try {
        connection = await pool.connect();

        await connection.query('BEGIN');

        const hash = await bcrypt.hash(parola, 12);

        // Conturile noi primesc automat rolul client.
        const result = await connection.query(
            `INSERT INTO users
                (nume, email, parola_hash, rol)
             VALUES ($1, $2, $3, 'client')
             RETURNING id, nume, email, rol`,
            [
                nume.trim(),
                email.trim().toLowerCase(),
                hash
            ]
        );

        const user = result.rows[0];

        // Creăm și profilul clientului.
        await connection.query(
            `INSERT INTO clients (user_id, telefon)
             VALUES ($1, $2)`,
            [user.id, telefon?.trim() || null]
        );

        await connection.query('COMMIT');

        await createSession(req, user.id);

        res.status(201).json({
            message: 'Cont creat cu succes!',
            user
        });

    } catch (err) {
        if (connection) {
            await connection.query('ROLLBACK').catch(() => {});
        }

        databaseError(err, res);

    } finally {
        if (connection) connection.release();
    }
});

// ==========================================
// ETAPA 3 - AUTENTIFICARE
// ==========================================

app.post('/api/auth/login', async (req, res) => {
    const { email, parola } = req.body || {};

    if (
        typeof email !== 'string' ||
        typeof parola !== 'string'
    ) {
        return res.status(400).json({
            error: 'Introdu e-mailul și parola.'
        });
    }

    try {
        const result = await pool.query(
            `SELECT id, nume, email, parola_hash, rol
             FROM users
             WHERE LOWER(email) = $1`,
            [email.trim().toLowerCase()]
        );

        const user = result.rows[0];

        const hashValid = user &&
            /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(
                user.parola_hash || ''
            );

        if (!hashValid ||
            !(await bcrypt.compare(parola, user.parola_hash))) {
            return res.status(401).json({
                error: 'E-mail sau parolă incorectă.'
            });
        }

        await createSession(req, user.id);

        res.json({
            message: 'Autentificare reușită!',
            user: {
                id: user.id,
                nume: user.nume,
                email: user.email,
                rol: user.rol
            }
        });

    } catch (err) {
        databaseError(err, res);
    }
});

// ==========================================
// VERIFICAREA UTILIZATORULUI
// ==========================================

app.get('/api/auth/me', (req, res) => {
    res.json({
        user: req.user || null
    });
});

// ==========================================
// DECONECTARE
// ==========================================

app.post('/api/auth/logout', (req, res) => {
    req.session.destroy(err => {
        if (err) {
            return res.status(500).json({
                error: 'Eroare la deconectare.'
            });
        }

        res.clearCookie('mirra.sid');

        res.json({
            message: 'Deconectare reușită.'
        });
    });
});

// ==========================================
// SERVICII PUBLICE
// ==========================================

app.get('/api/public/services', async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT id, nume_serviciu, pret,
                    durata_minute, descriere
             FROM services
             WHERE activ = TRUE
             ORDER BY id`
        );

        res.json(result.rows);

    } catch (err) {
        databaseError(err, res);
    }
});

// ==========================================
// PORTOFOLIU PUBLIC
// ==========================================

app.get('/api/public/portfolio', async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT id, titlu, categorie,
                    url_imagine, descriere
             FROM portfolio
             ORDER BY id`
        );

        res.json(result.rows);

    } catch (err) {
        databaseError(err, res);
    }
});

// ==========================================
// CLIENT - CREAREA UNEI PROGRAMĂRI
// ==========================================

app.post(
    '/api/me/bookings',
    requireRole('client'),
    async (req, res) => {

        const serviceId = validId(req.body?.service_id);
        const dataOra = req.body?.data_ora;

        if (!serviceId || !validDate(dataOra)) {
            return res.status(400).json({
                error: 'Alege serviciul și data.'
            });
        }

        try {
            const result = await pool.query(
                `INSERT INTO bookings
                    (client_id, service_id, data_ora, status)
                 SELECT c.id, s.id, $3::timestamp,
                        'in_asteptare'
                 FROM clients c
                 CROSS JOIN services s
                 WHERE c.user_id = $1
                   AND s.id = $2
                   AND s.activ = TRUE
                 RETURNING *`,
                [
                    req.user.id,
                    serviceId,
                    dataOra
                ]
            );

            if (!result.rows.length) {
                return res.status(400).json({
                    error: 'Serviciul sau profilul de client nu există.'
                });
            }

            res.status(201).json({
                message: 'Programare înregistrată.',
                booking: result.rows[0]
            });

        } catch (err) {
            databaseError(err, res);
        }
    }
);

// ==========================================
// VIZUALIZAREA PROGRAMĂRILOR
// ==========================================

app.get(
    '/api/me/bookings',
    requireLogin,
    async (req, res) => {

        try {
            let sql = `
                SELECT
                    b.id,
                    b.client_id,
                    b.service_id,
                    b.photographer_id,
                    to_char(
                        b.data_ora,
                        'YYYY-MM-DD"T"HH24:MI:SS'
                    ) AS data_ora,
                    b.status,
                    s.nume_serviciu,
                    uc.nume AS client_nume,
                    uf.nume AS fotograf_nume,
                    r.id AS review_id,
                    r.rating AS review_rating
                FROM bookings b
                JOIN clients c
                    ON c.id = b.client_id
                JOIN users uc
                    ON uc.id = c.user_id
                JOIN services s
                    ON s.id = b.service_id
                LEFT JOIN photographers p
                    ON p.id = b.photographer_id
                LEFT JOIN users uf
                    ON uf.id = p.user_id
                LEFT JOIN reviews r
                    ON r.booking_id = b.id
            `;

            let params = [];

            if (req.user.rol === 'client') {
                sql += ' WHERE c.user_id = $1';
                params = [req.user.id];
            }

            if (req.user.rol === 'fotograf') {
                sql += ' WHERE p.user_id = $1';
                params = [req.user.id];
            }

            sql += ' ORDER BY b.data_ora DESC, b.id DESC';

            const result = await pool.query(sql, params);

            res.json(result.rows);

        } catch (err) {
            databaseError(err, res);
        }
    }
);

// ==========================================
// CLIENT - ANULAREA UNEI PROGRAMĂRI
// ==========================================

app.patch(
    '/api/me/bookings/:id/cancel',
    requireRole('client'),
    async (req, res) => {

        const id = validId(req.params.id);

        if (!id) {
            return res.status(400).json({
                error: 'ID invalid.'
            });
        }

        try {
            const result = await pool.query(
                `UPDATE bookings b
                 SET status = 'anulat'
                 FROM clients c
                 WHERE b.id = $1
                   AND b.client_id = c.id
                   AND c.user_id = $2
                   AND b.status IN (
                       'in_asteptare', 'confirmat'
                   )
                 RETURNING b.id, b.status`,
                [id, req.user.id]
            );

            if (!result.rows.length) {
                return res.status(404).json({
                    error: 'Programarea nu poate fi anulată.'
                });
            }

            res.json({
                message: 'Programarea a fost anulată.',
                booking: result.rows[0]
            });

        } catch (err) {
            databaseError(err, res);
        }
    }
);

// ==========================================
// FOTOGRAF / ADMIN - MODIFICARE STATUS
// ==========================================

app.patch(
    '/api/me/bookings/:id/status',
    requireRole('fotograf', 'admin'),
    async (req, res) => {

        const id = validId(req.params.id);
        const status = req.body?.status;

        if (!id || !statuses.includes(status)) {
            return res.status(400).json({
                error: 'ID sau status invalid.'
            });
        }

        try {
            let sql;
            let params;

            if (req.user.rol === 'admin') {
                sql = `
                    UPDATE bookings
                    SET status = $1
                    WHERE id = $2
                    RETURNING id, status
                `;

                params = [status, id];

            } else {
                sql = `
                    UPDATE bookings b
                    SET status = $1
                    FROM photographers p
                    WHERE b.id = $2
                      AND b.photographer_id = p.id
                      AND p.user_id = $3
                    RETURNING b.id, b.status
                `;

                params = [status, id, req.user.id];
            }

            const result = await pool.query(sql, params);

            if (!result.rows.length) {
                return res.status(404).json({
                    error: 'Programare negăsită sau fără permisiune.'
                });
            }

            res.json({
                message: 'Status actualizat.',
                booking: result.rows[0]
            });

        } catch (err) {
            databaseError(err, res);
        }
    }
);

// ==========================================
// CLIENT - RECENZII
// ==========================================

app.post(
    '/api/me/reviews',
    requireRole('client'),
    async (req, res) => {

        const bookingId = validId(req.body?.booking_id);
        const rating = Number(req.body?.rating);
        const comentariu = req.body?.comentariu;

        if (
            !bookingId ||
            !Number.isInteger(rating) ||
            rating < 1 ||
            rating > 5 ||
            (comentariu != null &&
                (typeof comentariu !== 'string' ||
                    comentariu.length > 1000))
        ) {
            return res.status(400).json({
                error: 'Datele recenziei sunt invalide.'
            });
        }

        try {
            const result = await pool.query(
                `INSERT INTO reviews
                    (booking_id, rating, comentariu)
                 SELECT b.id, $2, $3
                 FROM bookings b
                 JOIN clients c
                    ON c.id = b.client_id
                 WHERE b.id = $1
                   AND c.user_id = $4
                   AND b.status = 'finalizat'
                 ON CONFLICT (booking_id) DO NOTHING
                 RETURNING *`,
                [
                    bookingId,
                    rating,
                    comentariu?.trim() || null,
                    req.user.id
                ]
            );

            if (!result.rows.length) {
                return res.status(409).json({
                    error: 'Programarea nu permite o recenzie nouă.'
                });
            }

            res.status(201).json({
                message: 'Recenzie salvată.',
                review: result.rows[0]
            });

        } catch (err) {
            databaseError(err, res);
        }
    }
);

// ==========================================
// ETAPA 5 - RAPORT CSV
// ==========================================

function csvCell(value) {
    let text = String(value ?? '');

    // Protecție împotriva formulelor Excel
    if (/^\s*[=+@-]/.test(text)) {
        text = "'" + text;
    }

    return '"' + text.replaceAll('"', '""') + '"';
}

app.get(
    '/api/reports/bookings.csv',
    requireRole('admin'),
    async (req, res) => {

        try {
            const result = await pool.query(`
                SELECT
                    b.id,
                    uc.nume AS client,
                    uc.email,
                    s.nume_serviciu AS serviciu,
                    s.pret,
                    COALESCE(
                        uf.nume, 'Nealocat'
                    ) AS fotograf,
                    to_char(
                        b.data_ora,
                        'DD.MM.YYYY HH24:MI'
                    ) AS data_ora,
                    b.status
                FROM bookings b
                JOIN clients c
                    ON c.id = b.client_id
                JOIN users uc
                    ON uc.id = c.user_id
                JOIN services s
                    ON s.id = b.service_id
                LEFT JOIN photographers p
                    ON p.id = b.photographer_id
                LEFT JOIN users uf
                    ON uf.id = p.user_id
                ORDER BY b.data_ora DESC
            `);

            const columns = [
                'ID', 'Client', 'Email',
                'Serviciu', 'Pret (lei)',
                'Fotograf', 'Data si ora', 'Status'
            ];

            const keys = [
                'id', 'client', 'email',
                'serviciu', 'pret',
                'fotograf', 'data_ora', 'status'
            ];

            const lines = [
                columns.map(csvCell).join(';')
            ];

            for (const row of result.rows) {
                lines.push(
                    keys.map(key => csvCell(row[key])).join(';')
                );
            }

            res.setHeader(
                'Content-Type',
                'text/csv; charset=utf-8'
            );

            res.setHeader(
                'Content-Disposition',
                'attachment; filename="mirra_programari.csv"'
            );

            res.send('\ufeff' + lines.join('\r\n'));

        } catch (err) {
            databaseError(err, res);
        }
    }
);

// ==========================================
// CELE 7 TABELE PENTRU CRUD
// ==========================================

const tables = {
    users: ['nume', 'email', 'rol'],

    services: [
        'nume_serviciu',
        'pret',
        'durata_minute',
        'descriere',
        'activ'
    ],

    clients: [
        'user_id',
        'telefon'
    ],

    photographers: [
        'user_id',
        'specializare'
    ],

    bookings: [
        'client_id',
        'service_id',
        'photographer_id',
        'data_ora',
        'status'
    ],

    reviews: [
        'booking_id',
        'rating',
        'comentariu'
    ],

    portfolio: [
        'titlu',
        'categorie',
        'url_imagine',
        'descriere'
    ]
};

const required = {
    users: ['nume', 'email', 'rol'],

    services: [
        'nume_serviciu',
        'pret',
        'durata_minute'
    ],

    clients: ['user_id'],

    photographers: ['user_id'],

    bookings: [
        'client_id',
        'service_id',
        'data_ora'
    ],

    reviews: ['booking_id', 'rating'],

    portfolio: [
        'titlu',
        'categorie',
        'url_imagine'
    ]
};

// Permitem numai aceste tabele.

app.param('table', (req, res, next, name) => {
    if (!Object.prototype.hasOwnProperty.call(tables, name)) {
        return res.status(404).json({
            error: 'Tabel inexistent.'
        });
    }

    next();
});

// Pregătirea datelor pentru INSERT și UPDATE.

function prepareData(table, body, creating) {
    const data = {};

    for (const field of tables[table]) {
        if (Object.prototype.hasOwnProperty.call(body, field)) {
            data[field] = body[field] === ''
                ? null
                : body[field];
        }
    }

    if (creating) {
        for (const field of required[table]) {
            if (data[field] === undefined ||
                data[field] === null) {
                throw new Error(
                    'Lipsește câmpul obligatoriu: ' + field
                );
            }
        }
    }

    if (table === 'users' &&
        data.rol !== undefined &&
        !roles.includes(data.rol)) {
        throw new Error('Rol invalid.');
    }

    if (table === 'bookings' &&
        data.status != null &&
        !statuses.includes(data.status)) {
        throw new Error('Status invalid.');
    }

    if (table === 'reviews' &&
        data.rating !== undefined) {
        const rating = Number(data.rating);

        if (!Number.isInteger(rating) ||
            rating < 1 ||
            rating > 5) {
            throw new Error('Ratingul trebuie să fie între 1 și 5.');
        }
    }

    if (table === 'services') {
        if (data.pret !== undefined &&
            (data.pret === null ||
                !Number.isFinite(Number(data.pret)) ||
                Number(data.pret) < 0)) {
            throw new Error('Preț invalid.');
        }

        if (data.durata_minute !== undefined &&
            (!Number.isInteger(Number(data.durata_minute)) ||
                Number(data.durata_minute) <= 0)) {
            throw new Error('Durată invalidă.');
        }
    }

    return data;
}

function returningColumns(table) {
    return table === 'users'
        ? 'id, nume, email, rol'
        : '*';
}

// ==========================================
// CRUD - READ
// ==========================================

app.get(
    '/api/:table',
    requireRole('admin'),
    async (req, res) => {

        const table = req.params.table;

        try {
            const result = await pool.query(
                `SELECT ${returningColumns(table)}
                 FROM "${table}"
                 ORDER BY id`
            );

            res.json(result.rows);

        } catch (err) {
            databaseError(err, res);
        }
    }
);

// ==========================================
// CRUD - READ DUPĂ ID
// ==========================================

app.get(
    '/api/:table/:id',
    requireRole('admin'),
    async (req, res) => {

        const table = req.params.table;
        const id = validId(req.params.id);

        if (!id) {
            return res.status(400).json({
                error: 'ID invalid.'
            });
        }

        try {
            const result = await pool.query(
                `SELECT ${returningColumns(table)}
                 FROM "${table}"
                 WHERE id = $1`,
                [id]
            );

            if (!result.rows.length) {
                return res.status(404).json({
                    error: 'Înregistrare negăsită.'
                });
            }

            res.json(result.rows[0]);

        } catch (err) {
            databaseError(err, res);
        }
    }
);

// ==========================================
// CRUD - CREATE
// ==========================================

app.post(
    '/api/:table',
    requireRole('admin'),
    async (req, res) => {

        const table = req.params.table;

        try {
            const data = prepareData(
                table,
                req.body || {},
                true
            );

            if (table === 'users') {
                if (!validPassword(req.body.parola)) {
                    throw new Error(
                        'Parola trebuie să aibă minimum 8 caractere.'
                    );
                }

                data.parola_hash = await bcrypt.hash(
                    req.body.parola,
                    12
                );
            }

            const fields = Object.keys(data);

            const values = fields.map(
                field => data[field]
            );

            const placeholders = fields.map(
                (_, index) => `$${index + 1}`
            );

            const result = await pool.query(
                `INSERT INTO "${table}"
                 (${fields.map(f => `"${f}"`).join(', ')})
                 VALUES (${placeholders.join(', ')})
                 RETURNING ${returningColumns(table)}`,
                values
            );

            res.status(201).json({
                message: 'Adăugat cu succes.',
                ...result.rows[0]
            });

        } catch (err) {
            if (err.code) {
                return databaseError(err, res);
            }

            res.status(400).json({
                error: err.message
            });
        }
    }
);

// ==========================================
// CRUD - UPDATE
// ==========================================

app.put(
    '/api/:table/:id',
    requireRole('admin'),
    async (req, res) => {

        const table = req.params.table;
        const id = validId(req.params.id);

        if (!id) {
            return res.status(400).json({
                error: 'ID invalid.'
            });
        }

        try {
            const data = prepareData(
                table,
                req.body || {},
                false
            );

            if (table === 'users' && req.body.parola) {
                if (!validPassword(req.body.parola)) {
                    throw new Error(
                        'Parola trebuie să aibă minimum 8 caractere.'
                    );
                }

                data.parola_hash = await bcrypt.hash(
                    req.body.parola,
                    12
                );
            }

            const fields = Object.keys(data);

            if (!fields.length) {
                return res.status(400).json({
                    error: 'Nu există date de modificat.'
                });
            }

            const values = fields.map(
                field => data[field]
            );

            const setClause = fields.map(
                (field, index) =>
                    `"${field}" = $${index + 1}`
            ).join(', ');

            const result = await pool.query(
                `UPDATE "${table}"
                 SET ${setClause}
                 WHERE id = $${fields.length + 1}
                 RETURNING ${returningColumns(table)}`,
                [...values, id]
            );

            if (!result.rows.length) {
                return res.status(404).json({
                    error: 'Înregistrare negăsită.'
                });
            }

            res.json({
                message: 'Modificat cu succes.',
                ...result.rows[0]
            });

        } catch (err) {
            if (err.code) {
                return databaseError(err, res);
            }

            res.status(400).json({
                error: err.message
            });
        }
    }
);

// ==========================================
// CRUD - DELETE
// ==========================================

app.delete(
    '/api/:table/:id',
    requireRole('admin'),
    async (req, res) => {

        const table = req.params.table;
        const id = validId(req.params.id);

        if (!id) {
            return res.status(400).json({
                error: 'ID invalid.'
            });
        }

        if (table === 'users' && id === req.user.id) {
            return res.status(400).json({
                error: 'Nu îți poți șterge propriul cont.'
            });
        }

        try {
            let sql;

            if (table === 'services') {
                // Ștergere logică
                sql = `
                    UPDATE services
                    SET activ = FALSE
                    WHERE id = $1
                    RETURNING id
                `;
            } else {
                // Ștergere fizică
                sql = `
                    DELETE FROM "${table}"
                    WHERE id = $1
                    RETURNING id
                `;
            }

            const result = await pool.query(sql, [id]);

            if (!result.rows.length) {
                return res.status(404).json({
                    error: 'Înregistrare negăsită.'
                });
            }

            res.json({
                message: table === 'services'
                    ? 'Serviciu dezactivat.'
                    : 'Înregistrare ștearsă.'
            });

        } catch (err) {
            databaseError(err, res);
        }
    }
);

// ==========================================
// CONFIGURAREA CONTULUI ADMINISTRATOR
// ==========================================

async function bootstrapAdmin() {
    const email = process.env.BOOTSTRAP_ADMIN_EMAIL
        ?.trim()
        .toLowerCase();

    const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;

    if (!email && !password) return;

    if (!email || !validPassword(password)) {
        throw new Error(
            'Configurează corect contul administrator în .env'
        );
    }

    const result = await pool.query(
        `SELECT id, rol, parola_hash
         FROM users
         WHERE LOWER(email) = $1`,
        [email]
    );

    const existing = result.rows[0];

    if (existing && existing.rol !== 'admin') {
        throw new Error(
            'Această adresă aparține unui cont care nu este administrator.'
        );
    }

    if (!existing) {
        const hash = await bcrypt.hash(password, 12);

        await pool.query(
            `INSERT INTO users
                (nume, email, parola_hash, rol)
             VALUES ($1, $2, $3, 'admin')`,
            [
                'Administrator Mirra Photos',
                email,
                hash
            ]
        );

        console.log('Contul administratorului a fost creat.');
        return;
    }

    const hasValidHash =
        /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(
            existing.parola_hash || ''
        );

    if (!hasValidHash ||
        process.env.BOOTSTRAP_ADMIN_RESET === 'true') {
        const hash = await bcrypt.hash(password, 12);

        await pool.query(
            `UPDATE users
             SET parola_hash = $1
             WHERE id = $2`,
            [hash, existing.id]
        );

        console.log('Parola administratorului a fost configurată.');
    }
}

// ==========================================
// INTERFAȚA WEB
// ==========================================

// Panoul CRUD este accesibil numai administratorului.

app.use('/admin', (req, res, next) => {
    if (!req.user || req.user.rol !== 'admin') {
        return res.redirect('/site/#cont');
    }

    next();

}, express.static(path.join(__dirname, 'admin')));

// Imaginile site-ului
app.use(
    '/imagini',
    express.static(path.join(__dirname, 'src', 'imagini'))
);

// Site-ul original Mirra Photos
app.use(
    '/site',
    express.static(path.join(__dirname, 'src'))
);

// Pagina principală
app.get('/', (req, res) => {
    res.redirect('/site/');
});

// ==========================================
// PORNIREA SERVERULUI
// ==========================================

async function startServer() {
    try {
        await pool.query('SELECT 1');

        await bootstrapAdmin();

        app.listen(PORT, '127.0.0.1', () => {
            console.log('================================');
            console.log('MIRRA PHOTOS - PROIECT FINAL');
            console.log('================================');
            console.log('Site: http://localhost:3000/site/');
            console.log('Admin: http://localhost:3000/admin/');
            console.log('Raport: http://localhost:3000/api/reports/bookings.csv');
            console.log('PostgreSQL conectat');
            console.log('================================');
        });

    } catch (err) {
        console.error(
            'Nu s-a putut porni serverul:',
            err.message
        );

        process.exitCode = 1;
        await pool.end();
    }
}

startServer();
