import React, { useState } from 'react';

export interface StaffFormData {
    name: string;
    role: string;
    telephone: string;
    telegram_id: string;
    /** Autofills the pesticide log per IDAPA 02.03.03.101.01(m). */
    applicator_license: string;
    /**
     * The GoTrue login for this person. Lower-cased and trimmed on save, and
     * empty saves as null. turfsheet.current_staff_id() matches it against the
     * signed-in email.
     */
    login_email: string;
    notes: string;
}

interface StaffFormProps {
    onSubmit: (data: StaffFormData) => void;
    onCancel: () => void;
    /** A Staff row, whose login_email may be null, maps in here. */
    initialData?: Partial<Omit<StaffFormData, 'login_email'>> & {
        login_email?: string | null;
    };
}

export default function StaffForm({ onSubmit, onCancel, initialData }: StaffFormProps) {
    const [formData, setFormData] = useState({
        name: initialData?.name ?? '',
        role: initialData?.role ?? '',
        telephone: initialData?.telephone ?? '',
        telegram_id: initialData?.telegram_id ?? '',
        applicator_license: initialData?.applicator_license ?? '',
        login_email: initialData?.login_email ?? '',
        notes: initialData?.notes ?? ''
    });

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        onSubmit(formData);
    };

    const formatPhone = (value: string): string => {
        const digits = value.replace(/\D/g, '').slice(0, 10);
        if (digits.length <= 3) return digits.length ? `(${digits}` : '';
        if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
        return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
    };

    const inputClasses = "w-full bg-dashboard-bg border border-border-color px-4 py-3 text-sm focus:border-turf-green outline-none transition-colors font-sans";
    const labelClasses = "block text-[0.65rem] font-heading font-black text-text-secondary uppercase tracking-widest mb-2";

    return (
        <form onSubmit={handleSubmit} className="space-y-6">
            <div>
                <label className={labelClasses}>Name *</label>
                <input
                    required
                    type="text"
                    className={inputClasses}
                    placeholder="e.g. John Smith"
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                />
            </div>

            <div>
                <label className={labelClasses}>Role *</label>
                <input
                    required
                    type="text"
                    className={inputClasses}
                    placeholder="e.g. Foreman, Worker, Specialist"
                    value={formData.role}
                    onChange={(e) => setFormData({ ...formData, role: e.target.value })}
                />
            </div>

            <div className="grid grid-cols-2 gap-4">
                <div>
                    <label className={labelClasses}>Telephone</label>
                    <input
                        type="text"
                        className={inputClasses}
                        placeholder="(208) 555-1234"
                        value={formData.telephone}
                        onChange={(e) => setFormData({ ...formData, telephone: formatPhone(e.target.value) })}
                    />
                </div>
                <div>
                    <label className={labelClasses}>Telegram ID</label>
                    <input
                        type="text"
                        className={inputClasses}
                        placeholder="e.g. @username"
                        value={formData.telegram_id}
                        onChange={(e) => setFormData({ ...formData, telegram_id: e.target.value })}
                    />
                </div>
            </div>

            <div>
                <label className={labelClasses}>Login Email</label>
                <input
                    type="email"
                    className={inputClasses}
                    placeholder="e.g. dale.prenner@example.test"
                    value={formData.login_email}
                    onChange={(e) =>
                        setFormData({ ...formData, login_email: e.target.value })
                    }
                />
                <p className="mt-1 text-[0.65rem] text-text-secondary font-sans">
                    The address this person signs in with. It links the login to this staff row,
                    so their name fills the applicator field. Leave blank if they do not sign in.
                </p>
            </div>

            <div>
                <label className={labelClasses}>Applicator License # (Idaho)</label>
                <input
                    type="text"
                    className={inputClasses}
                    placeholder="e.g. ID-12345 — leave blank if not an applicator"
                    value={formData.applicator_license}
                    onChange={(e) =>
                        setFormData({ ...formData, applicator_license: e.target.value })
                    }
                />
                <p className="mt-1 text-[0.65rem] text-text-secondary font-sans">
                    Autofills the pesticide application log when this person is the operator
                    (IDAPA 02.03.03.101.01(m)).
                </p>
            </div>

            <div>
                <label className={labelClasses}>Notes</label>
                <textarea
                    className={`${inputClasses} min-h-[100px] resize-none`}
                    placeholder="Add any additional notes or information..."
                    value={formData.notes}
                    onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                />
            </div>

            <div className="pt-4 flex gap-4">
                <button
                    type="button"
                    onClick={onCancel}
                    className="flex-1 px-6 py-4 border border-border-color text-text-secondary font-heading font-black text-[0.7rem] uppercase tracking-[0.2em] hover:bg-dashboard-bg transition-colors"
                >
                    Cancel
                </button>
                <button
                    type="submit"
                    className="flex-1 px-6 py-4 bg-turf-green text-white font-heading font-black text-[0.7rem] uppercase tracking-[0.2em] hover:bg-turf-green-dark transition-colors shadow-sm"
                >
                    {initialData ? 'Save Changes' : 'Create Staff Member'}
                </button>
            </div>
        </form>
    );
}
