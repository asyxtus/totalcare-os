import React from 'react'

type Measurement = {
  id: string
  recorded_at: string
  weight_kg: number | null
  height_cm: number | null
  waist_cm: number | null
  hip_cm: number | null
}

function bmiLabel(bmi: number, lang: 'en' | 'fr') {
  if (bmi < 18.5) return lang === 'fr' ? 'Insuffisance pondérale' : 'Underweight'
  if (bmi < 25) return lang === 'fr' ? 'Corpulence normale' : 'Normal range'
  if (bmi < 30) return lang === 'fr' ? 'Surpoids' : 'Overweight'
  if (bmi < 35) return lang === 'fr' ? 'Obésité classe I' : 'Obesity class I'
  if (bmi < 40) return lang === 'fr' ? 'Obésité classe II' : 'Obesity class II'
  return lang === 'fr' ? 'Obésité classe III' : 'Obesity class III'
}

export default function AnthropometrySummary({
  measurements,
  patientAge,
  lang,
}: {
  measurements: Measurement[]
  patientAge: number | null
  lang: 'en' | 'fr'
}) {
  const rows = measurements.filter((m) => m.weight_kg || m.height_cm || m.waist_cm || m.hip_cm)
  const latest = rows[0]
  const bmi = latest?.weight_kg && latest?.height_cm
    ? latest.weight_kg / Math.pow(latest.height_cm / 100, 2)
    : null
  const whtr = latest?.waist_cm && latest?.height_cm
    ? latest.waist_cm / latest.height_cm
    : null
  const whr = latest?.waist_cm && latest?.hip_cm
    ? latest.waist_cm / latest.hip_cm
    : null
  const adult = patientAge !== null && patientAge >= 18
  const previousWeight = rows.slice(1).find((m) => m.weight_kg != null)?.weight_kg ?? null
  const weightChange = latest?.weight_kg != null && previousWeight != null ? latest.weight_kg - previousWeight : null
  const weightChangePct = weightChange !== null && previousWeight && previousWeight > 0 ? (weightChange / previousWeight) * 100 : null

  return (
    <section style={{ margin: '1.25rem 0', padding: '14px 16px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)' }}>
      <h2 style={{ fontSize: 15, fontWeight: 600, margin: '0 0 8px' }}>{lang === 'fr' ? 'Anthropométrie et risque métabolique' : 'Anthropometry & metabolic risk'}</h2>
      {!latest ? (
        <p style={{ fontSize: 12, color: 'var(--color-text-secondary)', margin: 0 }}>{lang === 'fr' ? 'Aucune mesure anthropométrique enregistrée.' : 'No anthropometric measurements recorded yet.'}</p>
      ) : (
        <>
          <p style={{ fontSize: 11, color: 'var(--color-text-secondary)', margin: '0 0 10px' }}>{lang === 'fr' ? 'Dernière mesure' : 'Latest measurement'} · {new Date(latest.recorded_at).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-GB', { timeZone: 'Africa/Douala', dateStyle: 'medium', timeStyle: 'short' })}</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(110px,1fr))', gap: 10 }}>
            {latest.weight_kg != null && <div><div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'Poids' : 'Weight'}</div><strong>{latest.weight_kg} kg</strong></div>}
            {latest.height_cm != null && <div><div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'Taille' : 'Height'}</div><strong>{latest.height_cm} cm</strong></div>}
            {latest.waist_cm != null && <div><div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'Tour de taille' : 'Waist'}</div><strong>{latest.waist_cm} cm</strong></div>}
            {latest.hip_cm != null && <div><div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'Tour de hanches' : 'Hip'}</div><strong>{latest.hip_cm} cm</strong></div>}
            {bmi != null && <div><div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>BMI</div><strong>{bmi.toFixed(1)} kg/m²</strong><div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{adult ? bmiLabel(bmi, lang) : lang === 'fr' ? 'Interprétation pédiatrique requise' : 'Paediatric interpretation required'}</div></div>}
            {whtr != null && <div><div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>Waist/height</div><strong>{whtr.toFixed(2)}</strong></div>}
            {whr != null && <div><div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>Waist/hip</div><strong>{whr.toFixed(2)}</strong></div>}
          </div>
          {weightChange !== null && <p style={{ fontSize: 11, color: 'var(--color-text-secondary)', margin: '8px 0 0' }}>{lang === 'fr' ? 'Variation du poids depuis la mesure précédente' : 'Weight change since previous measurement'}: <strong>{weightChange > 0 ? '+' : ''}{weightChange.toFixed(1)} kg</strong>{weightChangePct !== null ? ` (${weightChangePct > 0 ? '+' : ''}${weightChangePct.toFixed(1)}%)` : ''}</p>}
          {!adult && <p style={{ fontSize: 11, color: 'var(--color-warning-text)', margin: '10px 0 0' }}>{lang === 'fr' ? 'Les seuils adultes de l’IMC ne sont pas appliqués. Utiliser un IMC-pour-l’âge selon les références pédiatriques validées.' : 'Adult BMI cut-offs are not applied. Use BMI-for-age with validated paediatric references.'}</p>}
          <p style={{ fontSize: 11, color: 'var(--color-text-secondary)', margin: '10px 0 0' }}>{lang === 'fr' ? 'Les ratios sont des indicateurs de dépistage et ne constituent pas un diagnostic. Le tour de taille doit être mesuré au milieu entre la dernière côte palpable et la crête iliaque, en fin d’expiration normale.' : 'Ratios are screening indicators, not diagnoses. Measure waist midway between the lowest palpable rib and iliac crest at the end of a normal expiration.'}</p>
          <p style={{ fontSize: 11, color: 'var(--color-text-secondary)', margin: '6px 0 0' }}>{lang === 'fr' ? 'Grossesse : ne pas utiliser l’IMC actuel pour conclure à une progression de l’obésité; se référer à l’IMC prégestationnel et à la prise de poids gestationnelle.' : 'Pregnancy: do not use current BMI to infer obesity progression; interpret using pre-pregnancy BMI and gestational weight gain.'}</p>
        </>
      )}
      {rows.length > 1 && <div style={{ marginTop: 12, borderTop: '1px solid var(--color-border-subtle)', paddingTop: 8 }}>
        <strong style={{ fontSize: 12 }}>{lang === 'fr' ? 'Historique récent' : 'Recent history'}</strong>
        {rows.slice(0, 5).map((m) => {
          const value = m.weight_kg && m.height_cm ? (m.weight_kg / Math.pow(m.height_cm / 100, 2)).toFixed(1) : null
          return <div key={m.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '5px 0', fontSize: 11, borderBottom: '1px solid var(--color-border-subtle)' }}>
            <span>{new Date(m.recorded_at).toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'en-GB', { timeZone: 'Africa/Douala' })}</span>
            <span>{m.weight_kg != null ? `${m.weight_kg} kg` : '—'}{value ? ` · BMI ${value}` : ''}{m.waist_cm != null ? ` · Waist ${m.waist_cm} cm` : ''}</span>
          </div>
        })}
      </div>}
    </section>
  )
}
