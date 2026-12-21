import { useState, useEffect } from 'react';
import { getCurrentWeather, NO_COORDINATES_MESSAGE } from '../services/weather';
import { fetchCourseSettings } from '../lib/pesticideData';
import { celsiusToFahrenheit, kmhToMph, whole } from '../lib/weatherUnits';
import type { WeatherData } from '../types/weather';

export function CompactWeather() {
  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [noCoordinates, setNoCoordinates] = useState(false);

  useEffect(() => {
    const load = async () => {
      try {
        const course = await fetchCourseSettings();
        if (!course || course.latitude == null || course.longitude == null) {
          setNoCoordinates(true);
          return;
        }
        const data = await getCurrentWeather(
          course.latitude,
          course.longitude,
          course.timezone
        );
        setWeather(data);
      } catch (err) {
        console.error(err);
      }
    };
    load();
  }, []);

  if (noCoordinates) {
    return (
      <div className="text-xs font-sans text-text-secondary">{NO_COORDINATES_MESSAGE}</div>
    );
  }

  if (!weather) return null;

  const temp = whole(celsiusToFahrenheit(weather.current.temperature_2m));
  const humidity = weather.current.relative_humidity_2m;
  // Open-Meteo answers km/h. Printing that figure with an "mph" label read 34
  // on a 21 mph morning, next to a weather panel that had converted properly.
  const windSpeed = whole(kmhToMph(weather.current.wind_speed_10m));
  // `||` swapped a true 0% for today's maximum and read as rain risk now.
  const precipProb = weather.current.precipitation_probability ??
                     weather.daily.precipitation_probability_max?.[0] ?? 0;
  const isRain = precipProb > 50;

  // Format sunrise/sunset times
  const formatTime = (isoString: string) => {
    const date = new Date(isoString);
    const hours = date.getHours();
    const minutes = date.getMinutes();
    const period = hours >= 12 ? 'PM' : 'AM';
    const hours12 = hours % 12 || 12;
    return `${hours12}:${minutes.toString().padStart(2, '0')} ${period}`;
  };

  const sunrise = weather.daily.sunrise?.[0] ? formatTime(weather.daily.sunrise[0]) : 'N/A';
  const sunset = weather.daily.sunset?.[0] ? formatTime(weather.daily.sunset[0]) : 'N/A';

  return (
    <div className="flex items-center gap-4 text-xs font-sans">
      {/* Temperature & Icon */}
      <div className="flex items-center gap-2">
        <span className="text-lg">{isRain ? '🌧️' : '☀️'}</span>
        <span className="font-heading font-bold text-sm text-text-primary">{temp}°F</span>
      </div>

      {/* Precipitation */}
      <div className="flex items-center gap-1 text-text-secondary">
        <i className="fa-solid fa-droplet text-[10px]"></i>
        <span>{precipProb}%</span>
      </div>

      {/* Humidity */}
      <div className="flex items-center gap-1 text-text-secondary">
        <i className="fa-solid fa-water text-[10px]"></i>
        <span>{humidity}%</span>
      </div>

      {/* Wind */}
      <div className="flex items-center gap-1 text-text-secondary">
        <i className="fa-solid fa-wind text-[10px]"></i>
        <span>{windSpeed} mph</span>
      </div>

      {/* Sunrise */}
      <div className="flex items-center gap-1 text-text-secondary">
        <i className="fa-solid fa-sun text-[10px]"></i>
        <span>{sunrise}</span>
      </div>

      {/* Sunset */}
      <div className="flex items-center gap-1 text-text-secondary">
        <i className="fa-solid fa-moon text-[10px]"></i>
        <span>{sunset}</span>
      </div>
    </div>
  );
}
