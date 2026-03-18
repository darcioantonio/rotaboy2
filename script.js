document.addEventListener('DOMContentLoaded', () => {
    // DOM Elements
    const stopsContainer = document.getElementById('stops-container');
    const addStopBtn = document.getElementById('add-stop-btn');
    const calculateBtn = document.getElementById('calculate-btn');
    const clearBtn = document.getElementById('clear-btn');
    const routeSummary = document.getElementById('route-summary');
    const toast = document.getElementById('toast');
    const totalDistanceEl = document.getElementById('total-distance');
    const totalTimeEl = document.getElementById('total-time');
    const googleMapsBtn = document.getElementById('google-maps-btn');

    // State
    let stopCount = 0;
    let map;
    let routingControl;
    let userLocation = null;
    let lastWaypoints = [];

    // Initialize Map
    function initMap() {
        // Default center (Sâo Paulo, Brasil)
        const initialCoords = [-23.5505, -46.6333];
        
        map = L.map('map', {
            zoomControl: false,
            attributionControl: false
        }).setView(initialCoords, 13);

        L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
            subdomains: 'abcd',
            maxZoom: 20
        }).addTo(map);

        L.control.zoom({
            position: 'bottomright'
        }).addTo(map);

        // Try to get user location immediately
        detectUserLocation();

        // Add 2 initial stops
        addStop();
        addStop();
    }

    // Detect User Location
    function detectUserLocation() {
        if ("geolocation" in navigator) {
            navigator.geolocation.getCurrentPosition(
                (position) => {
                    userLocation = L.latLng(position.coords.latitude, position.coords.longitude);
                    map.setView(userLocation, 15);
                    
                    // Add a pulse marker for current location
                    L.circleMarker(userLocation, {
                        radius: 8,
                        fillColor: "#6366f1",
                        color: "#fff",
                        weight: 2,
                        opacity: 1,
                        fillOpacity: 1
                    }).addTo(map).bindPopup("Você está aqui").openPopup();

                    // Pre-fill the first stop if it's empty
                    const firstInput = document.getElementById('stop-1');
                    if (firstInput && !firstInput.value) {
                        firstInput.value = 'Minha Localização';
                        firstInput.classList.add('location-detected');
                    }
                    
                    showToast('Localização detectada com sucesso!');
                },
                (error) => {
                    console.warn('Erro ao obter localização:', error.message);
                    showToast('Não foi possível obter sua localização automática.');
                }
            );
        }
    }

    // Add a new stop input group
    function addStop() {
        stopCount++;
        const stopId = `stop-${stopCount}`;
        
        const group = document.createElement('div');
        group.className = 'stop-input-group';
        group.id = `group-${stopId}`;
        
        const label = document.createElement('label');
        
        const wrapper = document.createElement('div');
        wrapper.className = 'input-wrapper';
        
        const input = document.createElement('input');
        input.type = 'text';
        input.id = stopId;
        input.className = 'stop-input';

        if (stopCount === 1) {
            // This is the origin (always user location by default)
            label.innerText = "📍";
            input.value = userLocation ? 'Minha Localização' : '';
            input.placeholder = 'Detectando sua localização...';
            input.readOnly = true; // Fixed origin
            input.classList.add('location-detected', 'origin-input');
        } else {
            const displayIndex = stopCount - 1;
            label.innerText = displayIndex;
            input.placeholder = `Endereço da entrega ${displayIndex}...`;
            
            const removeBtn = document.createElement('button');
            removeBtn.className = 'remove-stop';
            removeBtn.innerHTML = '×';
            removeBtn.title = 'Remover';
            removeBtn.onclick = () => removeStop(group.id);
            group.appendChild(removeBtn);
        }
        
        group.appendChild(label);
        group.appendChild(wrapper);
        wrapper.appendChild(input);
        
        stopsContainer.appendChild(group);
        if (stopCount > 2) input.focus();
    }

    function removeStop(groupId) {
        const group = document.getElementById(groupId);
        if (group) {
            group.remove();
            reorderStops();
        }
    }

    function reorderStops() {
        const groups = stopsContainer.querySelectorAll('.stop-input-group');
        let index = 1;
        groups.forEach((group) => {
            const label = group.querySelector('label');
            const input = group.querySelector('input');
            
            if (index === 1) {
                label.innerText = "📍";
                input.id = 'stop-1';
            } else {
                const displayIndex = index - 1;
                label.innerText = displayIndex;
                input.id = `stop-${index}`;
                input.placeholder = `Endereço da entrega ${displayIndex}...`;
            }
            index++;
        });
        stopCount = groups.length;
    }

    async function geocode(address) {
        if (address.toLowerCase() === 'minha localização' && userLocation) {
            return userLocation;
        }
        if (!address.trim()) return null;
        
        try {
            const response = await fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(address)}&limit=1`);
            const data = await response.json();
            if (data && data.length > 0) {
                return L.latLng(data[0].lat, data[0].lon);
            }
        } catch (error) {
            console.error('Geocoding error:', error);
        }
        return null;
    }

    function showToast(message) {
        toast.innerText = message;
        toast.className = 'toast';
        setTimeout(() => {
            toast.className = 'toast hidden';
        }, 3000);
    }

    // --- Optimization Logic (Nearest Neighbor) ---
    function optimizeRoute(startNode, nodes) {
        let optimized = [startNode];
        let remaining = [...nodes];
        let current = startNode;

        while (remaining.length > 0) {
            let nearestIndex = 0;
            let minDist = current.distanceTo(remaining[0]);

            for (let i = 1; i < remaining.length; i++) {
                let d = current.distanceTo(remaining[i]);
                if (d < minDist) {
                    minDist = d;
                    nearestIndex = i;
                }
            }

            current = remaining[nearestIndex];
            optimized.push(current);
            remaining.splice(nearestIndex, 1);
        }
        return optimized;
    }

    async function calculateRoute() {
        const inputs = stopsContainer.querySelectorAll('.stop-input');
        const validAddresses = Array.from(inputs).map(i => i.value).filter(v => v.trim() !== "");
        
        if (validAddresses.length < 2) {
            showToast('Insira pelo menos 2 endereços.');
            return;
        }

        calculateBtn.innerText = 'Otimizando...';
        calculateBtn.disabled = true;

        try {
            const points = [];
            for (const addr of validAddresses) {
                const pt = await geocode(addr);
                if (pt) points.push(pt);
                else {
                    showToast(`Endereço não encontrado: ${addr}`);
                    resetBtnState();
                    return;
                }
            }

            // Always use the first point as the start
            const startPoint = points[0];
            const otherPoints = points.slice(1);
            
            // Optimize the order of the remaining points based on the start
            const optimizedPoints = optimizeRoute(startPoint, otherPoints);
            lastWaypoints = optimizedPoints;

            if (routingControl) map.removeControl(routingControl);

            routingControl = L.Routing.control({
                waypoints: optimizedPoints,
                router: L.Routing.osrmv1({
                    serviceUrl: `https://router.project-osrm.org/route/v1`
                }),
                lineOptions: {
                    styles: [{ color: '#6366f1', opacity: 0.8, weight: 6 }]
                },
                createMarker: function(i, wp) {
                    const isStart = i === 0;
                    return L.marker(wp.latLng, {
                        icon: L.divIcon({
                            className: 'custom-marker',
                            html: `<div style="background-color: ${isStart ? '#38bdf8' : '#ec4899'}; color: white; width: 28px; height: 28px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-weight: bold; border: 2px solid white; box-shadow: 0 2px 10px rgba(0,0,0,0.4);">${i + 1}</div>`,
                            iconSize: [28, 28],
                            iconAnchor: [14, 14]
                        })
                    });
                },
                addWaypoints: false,
                draggableWaypoints: false,
                show: false
            }).on('routesfound', function(e) {
                const summary = e.routes[0].summary;
                totalDistanceEl.innerText = (summary.totalDistance / 1000).toFixed(2) + ' km';
                totalTimeEl.innerText = Math.round(summary.totalTime / 60) + ' min';
                routeSummary.classList.remove('hidden');
                googleMapsBtn.classList.remove('hidden');
                showToast('Melhor rota calculada!');
            }).addTo(map);

        } catch (err) {
            console.error(err);
            showToast('Erro ao calcular rota.');
        } finally {
            resetBtnState();
        }
    }

    function openInGoogleMaps() {
        if (!lastWaypoints || lastWaypoints.length < 2) return;

        const origin = `${lastWaypoints[0].lat},${lastWaypoints[0].lng}`;
        const destination = `${lastWaypoints[lastWaypoints.length - 1].lat},${lastWaypoints[lastWaypoints.length - 1].lng}`;
        
        let waypoints = "";
        if (lastWaypoints.length > 2) {
            const intermediate = lastWaypoints.slice(1, -1);
            waypoints = intermediate.map(w => `${w.lat},${w.lng}`).join('|');
        }

        const url = `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${destination}&waypoints=${encodeURIComponent(waypoints)}&travelmode=driving`;
        window.open(url, '_blank');
    }

    function resetBtnState() {
        calculateBtn.innerText = 'Calcular Melhor Rota';
        calculateBtn.disabled = false;
    }

    function clearInputs() {
        stopsContainer.innerHTML = '';
        stopCount = 0;
        addStop();
        addStop();
        if (routingControl) {
            map.removeControl(routingControl);
            routingControl = null;
        }
        routeSummary.classList.add('hidden');
        googleMapsBtn.classList.add('hidden');
        lastWaypoints = [];
        if (userLocation) map.setView(userLocation, 15);
    }

    addStopBtn.addEventListener('click', addStop);
    calculateBtn.addEventListener('click', calculateRoute);
    clearBtn.addEventListener('click', clearInputs);
    googleMapsBtn.addEventListener('click', openInGoogleMaps);
    
    stopsContainer.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') calculateRoute();
    });

    initMap();
});
